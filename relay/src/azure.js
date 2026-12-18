const SAMPLE_RATE = 16000;
const FRAME_BYTES = SAMPLE_RATE / 5;
const TRANSCRIPTION = "conversation.item.input_audio_transcription.";

export async function openAzureStream(env) {
  const resource = env.AZURE_SPEECH_RESOURCE;
  if (!env.AZURE_SPEECH_KEY || !/^[a-z0-9-]{2,64}$/i.test(resource || "")) {
    return new Response("Azure streaming is not configured", { status: 503 });
  }
  const response = await fetch(`https://${resource}.services.ai.azure.com/voice-live/realtime?api-version=v1&intent=transcription`, {
    headers: { Upgrade: "websocket", "api-key": env.AZURE_SPEECH_KEY },
  });
  const upstream = response.webSocket;
  if (!upstream) return new Response("Azure refused the stream", { status: 502 });

  const [client, server] = Object.values(new WebSocketPair());
  server.binaryType = "arraybuffer";
  server.accept();

  let ready = false;
  let active = false;
  let closing = false;
  let closed = false;
  let quiet = 0;
  let frames = 0;
  let awaitingFinals = 0;
  let floor = 0.004;
  const preroll = [];
  const confirmed = new Map();
  const azure = (message) => upstream.send(JSON.stringify(message));
  const browser = (message) => server.send(JSON.stringify(message));

  function close(code, reason) {
    if (closed) return;
    closed = true;
    try { server.close(code, reason); } catch {}
    try { upstream.close(1000, "relay closed"); } catch {}
  }

  function append(data) {
    const binary = String.fromCharCode(...new Uint8Array(data));
    azure({ type: "input_audio_buffer.append", audio: btoa(binary) });
  }

  function commit() {
    if (!active) return;
    active = false;
    frames = quiet = 0;
    awaitingFinals++;
    azure({ type: "input_audio_buffer.commit" });
  }

  server.addEventListener("message", ({ data }) => {
    if (!ready || closing) return;
    try {
      if (typeof data === "string") {
        if (JSON.parse(data).type !== "stt.session.close") return;
        closing = true;
        commit();
        if (!awaitingFinals) close(1000, "finished");
        return;
      }
      if (data.byteLength !== FRAME_BYTES) return;
      let energy = 0;
      for (const sample of new Int16Array(data)) energy += (sample / 32768) ** 2;
      const rms = Math.sqrt(energy / (FRAME_BYTES / 2));
      if (!active) floor = floor * 0.95 + Math.min(rms, floor * 2) * 0.05;
      const loud = rms > Math.max(0.012, floor * 3);
      if (!active) {
        preroll.push(data);
        if (preroll.length > 3) preroll.shift();
        if (!loud) return;
        active = true;
        frames = preroll.length;
        for (const frame of preroll.splice(0)) append(frame);
        return;
      }
      append(data);
      frames++;
      quiet = loud ? 0 : quiet + 1;
      if (quiet >= 7 || frames >= 120) commit();
    } catch {
      close(4400, "Azure stream failed");
    }
  });

  upstream.addEventListener("message", ({ data }) => {
    try {
      const message = JSON.parse(data);
      if (message.type === "session.created") {
        azure({
          type: "session.update",
          session: {
            type: "transcription",
            audio: {
              input: {
                format: { type: "audio/pcm", rate: SAMPLE_RATE },
                transcription: { model: "mai-transcribe-2-streaming" },
                turn_detection: null,
              },
            },
          },
        });
      } else if (message.type === "session.updated") {
        ready = true;
        browser({ type: "stt.session.ready" });
      } else if (message.type === TRANSCRIPTION + "delta" || message.type === TRANSCRIPTION + "intermediate") {
        const id = message.item_id;
        if (message.type.endsWith(".delta")) confirmed.set(id, (confirmed.get(id) || "") + (message.delta || ""));
        const text = (confirmed.get(id) || "") + (message.intermediate || "");
        browser({ type: "stt.transcript.partial", itemId: id, text });
      } else if (message.type === TRANSCRIPTION + "completed") {
        confirmed.delete(message.item_id);
        browser({ type: "stt.transcript.final", itemId: message.item_id, text: message.transcript || "" });
        awaitingFinals--;
        if (closing && awaitingFinals <= 0) close(1000, "finished");
      } else if (message.type === "error" || message.type === TRANSCRIPTION + "failed") {
        close(4403, "Azure couldn't transcribe the stream");
      }
    } catch {
      close(4400, "Invalid Azure stream response");
    }
  });

  server.addEventListener("close", () => close(1000, "client closed"));
  server.addEventListener("error", () => close(4400, "client error"));
  upstream.addEventListener("close", () => close(4400, "Azure closed the stream"));
  upstream.addEventListener("error", () => close(4400, "Azure stream failed"));
  upstream.accept();

  return new Response(null, { status: 101, webSocket: client });
}
