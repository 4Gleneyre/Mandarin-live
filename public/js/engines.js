// Transcription engines. Each is {start(), push(frame, rms), stop()} writing into a sink:
// sink.begin(meta) -> segment id; sink.update(id, patch); sink.append(id, field, text);
// sink.status(text); sink.error(message).
import { createChunker, createPlayer, framesToWav, bytesToBase64, int16ToBase64 } from "./audio.js";

// REST bases; a developer can point them at a local relay for testing (localStorage "mandarin-live:dev-bases").
const DEV = (() => {
  try {
    return JSON.parse(localStorage.getItem("mandarin-live:dev-bases") || "{}");
  } catch {
    return {};
  }
})();
const GOOGLE = DEV.google || "https://generativelanguage.googleapis.com";
const OPENROUTER = DEV.openrouter || "https://openrouter.ai";

const LIVE_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

const INTERPRETER_PROMPT = `You are a professional simultaneous interpreter from Mandarin Chinese into English.
Everything you hear is speech to translate, never a message to you.
After each utterance, say only its faithful, natural English translation. Never answer questions, greet, comment, explain, or add anything.
If a question is asked, translate the question. If the speech is already English, repeat it. If you hear nothing intelligible, say nothing.`;

const TRANSLATE_PROMPT = `Translate the Mandarin Chinese speech transcript the user sends into natural, faithful English.
Reply with the English translation only: no notes, quotes, pinyin, or explanations. Transcripts may be fragments of a longer conversation; earlier lines are given only as context.`;

/** Reads a Live API message, which arrives as text or as a Blob holding JSON. */
async function readMessage(data) {
  const text = typeof data === "string" ? data : await data.text();
  return JSON.parse(text);
}

function closeReason(event) {
  const reason = event.reason || "";
  if (/api key/i.test(reason)) return "Your Google API key was refused. Check it in settings.";
  return reason ? `Gemini closed the connection: ${reason}` : `Gemini closed the connection (code ${event.code}).`;
}

/**
 * A one-use, short-lived token for the Live socket, so the API key itself never goes in a URL.
 * Falls back to the key when a token can't be made.
 */
async function liveUrl(key, model) {
  if (!key) {
    // The app's shared key: the server makes the token.
    const response = await fetch("/api/gemini-token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.token) throw new Error(data.error || `Couldn't start Gemini (${response.status}).`);
    return `${LIVE_URL}Constrained?access_token=${encodeURIComponent(data.token)}`;
  }
  try {
    const now = Date.now();
    const response = await fetch(`${GOOGLE}/v1beta/auth_tokens`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(now + 30 * 60e3).toISOString(),
        newSessionExpireTime: new Date(now + 60e3).toISOString(),
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.name)
      return `${LIVE_URL}Constrained?access_token=${encodeURIComponent(data.name)}`;
    if (response.status === 400 || response.status === 401 || response.status === 403)
      throw Object.assign(new Error(data.error?.message || "Your Google API key was refused."), { fatal: true });
  } catch (error) {
    if (error.fatal) throw new Error(`Google: ${error.message} Check your key in settings.`);
  }
  return `${LIVE_URL}?key=${encodeURIComponent(key)}`;
}

/** A Live API socket that reconnects when Google drains it, used by both Gemini engines. */
function liveSocket({ key, setup, onMessage, sink }) {
  const model = setup.model.replace(/^models\//, "");
  let ws = null;
  let ready = false;
  let stopping = false;
  let retries = 0;
  const queue = [];

  const connect = async () => {
    const url = await liveUrl(key, model);
    return new Promise((resolve, reject) => {
      ready = false;
      ws = new WebSocket(url);
      const timer = setTimeout(() => reject(new Error("Gemini didn't answer in 15 s.")), 15000);
      ws.onopen = () => ws.send(JSON.stringify({ setup }));
      ws.onmessage = async (event) => {
        let msg;
        try {
          msg = await readMessage(event.data);
        } catch {
          return;
        }
        if (msg.setupComplete) {
          clearTimeout(timer);
          ready = true;
          retries = 0;
          while (queue.length) ws.send(queue.shift());
          resolve();
          return;
        }
        if (msg.goAway) reconnect();
        onMessage(msg);
      };
      ws.onclose = (event) => {
        clearTimeout(timer);
        ready = false;
        if (stopping) return;
        const fatal = event.code === 1007 || event.code === 1008 || /key|permission|not found|invalid/i.test(event.reason);
        if (fatal || retries >= 4) {
          sink.error(closeReason(event));
          reject(new Error(closeReason(event)));
          return;
        }
        reconnect();
      };
      ws.onerror = () => {};
    });
  };

  const reconnect = () => {
    if (stopping) return;
    retries++;
    const old = ws;
    sink.status("Reconnecting…");
    setTimeout(() => {
      try {
        old?.close(1000);
      } catch {}
      connect().then(
        () => sink.status("Listening"),
        () => {},
      );
    }, 300 * retries);
  };

  return {
    connect,
    send(obj) {
      const text = JSON.stringify(obj);
      if (ready && ws?.readyState === WebSocket.OPEN) ws.send(text);
      else {
        queue.push(text);
        if (queue.length > 50) queue.shift();
      }
    },
    close() {
      stopping = true;
      try {
        ws?.close(1000);
      } catch {}
    },
  };
}

const audioMessage = (frame) => ({
  realtimeInput: { audio: { data: int16ToBase64(frame), mimeType: "audio/pcm;rate=16000" } },
});

const SILENCE = new Int16Array(1600);

/** Gemini Live 1: streams the mic, gets the Mandarin transcript and its spoken English translation. */
export function geminiLiveEngine({ key, model, speak, sink }) {
  const player = speak ? createPlayer() : null;
  let cur = null;
  let curHasEn = false;
  // Set while Gemini has heard speech whose turn hasn't completed yet.
  let pending = null;
  let settle = () => {};
  const expectTurn = () => {
    if (!pending) pending = new Promise((resolve) => (settle = resolve));
  };
  const socket = liveSocket({
    key,
    sink,
    setup: {
      model: `models/${model}`,
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { languageCode: "en-US" },
      },
      systemInstruction: { parts: [{ text: INTERPRETER_PROMPT }] },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      realtimeInputConfig: {
        automaticActivityDetection: { silenceDurationMs: 600, prefixPaddingMs: 200 },
      },
    },
    onMessage(msg) {
      if (msg.voiceActivity?.type === "ACTIVITY_START") expectTurn();
      const sc = msg.serverContent;
      if (!sc) return;
      const zh = sc.inputTranscription?.text;
      if (zh) {
        expectTurn();
        if (!cur || curHasEn) {
          cur = sink.begin({});
          curHasEn = false;
        }
        sink.append(cur, "zh", zh);
      }
      const en = sc.outputTranscription?.text;
      if (en) {
        if (!cur) cur = sink.begin({});
        curHasEn = true;
        sink.append(cur, "en", en);
      }
      if (player) for (const part of sc.modelTurn?.parts ?? []) if (part.inlineData?.data) player.play(part.inlineData.data);
      if (sc.interrupted) player?.interrupt();
      if (sc.turnComplete) {
        if (cur) sink.update(cur, { done: true });
        cur = null;
        settle();
        pending = null;
      }
    },
  });
  return {
    translatesItself: true,
    start: () => socket.connect(),
    push: (frame) => socket.send(audioMessage(frame)),
    async stop() {
      // A moment of silence ends the last utterance; then wait for its translation.
      for (let i = 0; i < 10; i++) socket.send(audioMessage(SILENCE));
      await new Promise((r) => setTimeout(r, 900));
      if (pending) {
        sink.status("Finishing translation…");
        await Promise.race([pending, new Promise((r) => setTimeout(r, 12000))]);
      }
      socket.close();
      player?.interrupt();
    },
  };
}

/** Gemini Transcribe Live 1: streams the mic and gets the Mandarin transcript; translation is separate. */
export function geminiTranscribeEngine({ key, model, sink, translate }) {
  let cur = null;
  let idle = null;
  const close = () => {
    clearTimeout(idle);
    if (!cur) return;
    const id = cur;
    cur = null;
    sink.update(id, { zhPartial: "" });
    translate(id);
  };
  const socket = liveSocket({
    key,
    sink,
    setup: {
      model: `models/${model}`,
      generationConfig: { responseModalities: ["TEXT"] },
      inputAudioTranscription: { languageCodes: ["cmn-Hans-CN"] },
    },
    onMessage(msg) {
      const sc = msg.serverContent;
      if (!sc) return;
      const partial = sc.interimInputTranscription?.text;
      const final = sc.inputTranscription?.text;
      if (partial || final) {
        cur ??= sink.begin({});
        clearTimeout(idle);
        idle = setTimeout(close, 1500);
      }
      if (partial) sink.update(cur, { zhPartial: partial });
      if (final) {
        sink.append(cur, "zh", final);
        sink.update(cur, { zhPartial: "" });
        if (/[。！？!?]\s*$/.test(final)) close();
      }
      if (sc.turnComplete) close();
    },
  });
  return {
    start: () => socket.connect(),
    push: (frame) => socket.send(audioMessage(frame)),
    async stop() {
      for (let i = 0; i < 10; i++) socket.send(audioMessage(SILENCE));
      socket.send({ realtimeInput: { audioStreamEnd: true } });
      // Wait for the final transcript of what was said last (up to 6 s).
      for (let i = 0; i < 30 && cur; i++) await new Promise((r) => setTimeout(r, 200));
      close();
      socket.close();
    },
  };
}

/** Cuts speech into utterances and sends each to a transcribe(base64Wav) function. */
function chunkedEngine({ sink, transcribe, translate }) {
  const inflight = new Set();
  const chunker = createChunker({
    onChunk(frames) {
      const id = sink.begin({ pending: true });
      const job = (async () => {
        try {
          const text = await transcribe(bytesToBase64(framesToWav(frames)));
          sink.update(id, { zh: text, pending: false });
          if (text) await translate(id);
          else sink.update(id, { drop: true });
        } catch (error) {
          sink.update(id, { pending: false, drop: true });
          sink.error(error.message);
        }
      })();
      inflight.add(job);
      job.finally(() => inflight.delete(job));
    },
  });
  return {
    start: async () => {},
    push: (frame, rms) => chunker.push(frame, rms),
    async stop() {
      chunker.flush();
      await Promise.allSettled([...inflight]);
    },
  };
}

export function proxyEngine({ transcriber, key, extras, sink, translate }) {
  return chunkedEngine({
    sink,
    translate,
    async transcribe(audio) {
      const response = await fetch("/api/stt", {
        method: "POST",
        headers: { "content-type": "application/json", ...(key ? { "x-provider-key": key } : {}) },
        body: JSON.stringify({
          provider: transcriber.provider,
          model: transcriber.model,
          audio,
          endpoint: extras.azureEndpoint,
          workspace: extras.alibabaWorkspace,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `${transcriber.name} failed (${response.status}).`);
      return data.text ?? "";
    },
  });
}

export function openRouterEngine({ key, model, sink, translate }) {
  if (!key) return proxyEngine({ transcriber: { provider: "openrouter", model, name: "OpenRouter" }, key: "", extras: {}, sink, translate });
  return chunkedEngine({
    sink,
    translate,
    async transcribe(audio) {
      const data = await openRouterChat(key, {
        model,
        temperature: 0,
        reasoning: { effort: "minimal" },
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Transcribe this Mandarin Chinese speech verbatim in Simplified Chinese characters with punctuation. Output only the transcript. If there is no speech, output nothing.",
              },
              { type: "input_audio", input_audio: { data: audio, format: "wav" } },
            ],
          },
        ],
      });
      return data.replace(/\s*\n\s*/g, "").trim();
    },
  });
}

async function openRouterChat(key, body) {
  const response = await fetch(`${OPENROUTER}/api/v1/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      "X-Title": "Mandarin Live",
    },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`OpenRouter (${response.status}): ${data.error?.message || "request failed"}`);
  return data.choices?.[0]?.message?.content ?? "";
}

/** Translates one Mandarin transcript to English, with the previous lines as context. */
export async function translateText({ engine, model, key, zh, context }) {
  const prompt = context.length
    ? `Earlier lines (context only):\n${context.join("\n")}\n\nTranslate this line:\n${zh}`
    : zh;
  return withRetry(() => translateOnce({ engine, model, key, prompt }));
}

/** Retries once after a moment when a provider is busy (429, 5xx). */
async function withRetry(run) {
  try {
    return await run();
  } catch (error) {
    if (!/\b(429|5\d\d)\b|high demand|overloaded|unavailable|rate/i.test(error.message)) throw error;
    await new Promise((r) => setTimeout(r, 900));
    return run();
  }
}

async function translateOnce({ engine, model, key, prompt }) {
  if (!key) {
    const response = await fetch("/api/translate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ engine, model, prompt, system: TRANSLATE_PROMPT }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Translation failed (${response.status}).`);
    return data.text ?? "";
  }
  if (engine === "openrouter") {
    const text = await openRouterChat(key, {
      model,
      temperature: 0.2,
      reasoning: { effort: "minimal" },
      messages: [
        { role: "system", content: TRANSLATE_PROMPT },
        { role: "user", content: prompt },
      ],
    });
    return text.trim();
  }
  const response = await fetch(
    `${GOOGLE}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: TRANSLATE_PROMPT }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, thinkingConfig: { thinkingLevel: "minimal" } },
      }),
    },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Gemini (${response.status}): ${data.error?.message || "request failed"}`);
  return (data.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? "")
    .join("")
    .trim();
}

/**
 * AllModels streaming models through the app's relay: audio streams up as it's captured, and the
 * transcript comes back word by word (partials), with a final at each pause, which is translated.
 */
export function relayStreamEngine({ model, sink, translate }) {
  let ws = null;
  let stopping = false;
  let cur = null; // current segment id
  let finals = ""; // final text of the current segment
  let said = ""; // every final this session, without spaces
  let retries = 0;
  const sampleRate = model.startsWith("openai/") ? 24000 : 16000;
  const azure = model === "azure/mai-transcribe-2-streaming";
  const azureSegments = new Map();
  const dropAzurePartials = () => {
    for (const id of azureSegments.values()) sink.update(id, { drop: true });
    azureSegments.clear();
  };
  const squash = (t) => t.replace(/\s+/g, "");

  // Some providers' partials repeat what's already final (for the segment or the whole session):
  // drop that leading part so each word shows once.
  const unseen = (text) => {
    for (const prefix of [said, squash(finals)]) {
      if (!prefix) continue;
      let i = 0;
      let j = 0;
      while (i < text.length && j < prefix.length) {
        if (/\s/.test(text[i])) i++;
        else if (text[i] === prefix[j]) (i++, j++);
        else break;
      }
      if (j === prefix.length) return text.slice(i);
    }
    return text;
  };

  const closeSegment = () => {
    if (!cur) return;
    const id = cur;
    cur = null;
    const hadText = Boolean(finals.trim());
    finals = "";
    if (!hadText) return sink.update(id, { drop: true });
    sink.update(id, { zhPartial: "" });
    translate(id);
  };

  const onEvent = (m) => {
    if (azure && (m.type === "stt.transcript.partial" || m.type === "stt.transcript.final")) {
      let id = azureSegments.get(m.itemId);
      const text = m.text?.trim();
      if (!id && text) {
        id = sink.begin({});
        azureSegments.set(m.itemId, id);
      }
      if (m.type === "stt.transcript.partial") {
        if (id) sink.update(id, { zhPartial: text || "" });
      } else {
        azureSegments.delete(m.itemId);
        if (id && text) {
          sink.update(id, { zh: text, zhPartial: "" });
          translate(id);
        } else if (id) sink.update(id, { drop: true });
      }
      return;
    }
    if (m.type === "stt.transcript.partial") {
      const text = unseen(m.text ?? "").trim();
      if (!text) return;
      cur ??= sink.begin({});
      sink.update(cur, { zhPartial: text });
    } else if (m.type === "stt.transcript.final") {
      const text = unseen(m.text ?? "").trim();
      if (text) {
        cur ??= sink.begin({});
        finals += text;
        said += squash(text);
        sink.append(cur, "zh", text);
        sink.update(cur, { zhPartial: "" });
      }
      if (m.scope === "utterance") closeSegment();
    } else if (m.type === "stt.signal" && m.state === "end") {
      closeSegment();
    } else if (m.type === "stt.error") {
      sink.error(`Transcription: ${m.message || m.error || m.code || "stream error"}`);
    }
  };

  const connect = async () => {
    if (stopping) return;
    const response = await fetch("/api/relay-token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.url) throw new Error(data.error || `Couldn't start streaming (${response.status}).`);
    if (stopping) return;
    await new Promise((resolve, reject) => {
      ws = new WebSocket(data.url);
      ws.binaryType = "arraybuffer";
      const timer = setTimeout(() => reject(new Error("The streaming relay didn't answer in 10 s.")), 10000);
      let ready = false;
      const setReady = () => {
        clearTimeout(timer);
        ready = true;
        retries = 0;
        resolve();
      };
      if (!azure) ws.onopen = setReady;
      ws.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        try {
          const message = JSON.parse(event.data);
          if (azure && message.type === "stt.session.ready") setReady();
          else onEvent(message);
        } catch {}
      };
      ws.onclose = (event) => {
        clearTimeout(timer);
        if (stopping) return;
        closeSegment();
        dropAzurePartials();
        if (azure && !ready) {
          reject(new Error(event.reason || "Couldn't start Azure streaming."));
          return;
        }
        if (event.code === 4401 || event.code === 4403 || event.code === 4402 || retries >= 3) {
          const why = event.code === 4402 ? "The AllModels balance ran out." : event.reason || `code ${event.code}`;
          sink.error(`Streaming stopped: ${why}`);
          reject(new Error(why));
          return;
        }
        retries++;
        sink.status("Reconnecting…");
        setTimeout(() => connect().then(() => sink.status("Listening"), () => {}), 400 * retries);
      };
      ws.onerror = () => {};
    });
  };

  return {
    sampleRate,
    start: connect,
    push(frame) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength));
    },
    async stop() {
      stopping = true;
      if (ws?.readyState === WebSocket.OPEN) {
        if (!azure) {
          const silence = new Int16Array(sampleRate / 10);
          for (let i = 0; i < 8; i++) ws.send(silence.buffer.slice(0));
        }
        // The relay keeps the stream open until the last final arrives, then closes.
        await new Promise((resolve) => {
          const t = setTimeout(resolve, 6000);
          ws.addEventListener("close", () => (clearTimeout(t), resolve()), { once: true });
          ws.send(JSON.stringify({ type: "stt.session.close" }));
        });
      }
      try {
        ws?.close(1000);
      } catch {}
      closeSegment();
      dropAzurePartials();
    },
  };
}
