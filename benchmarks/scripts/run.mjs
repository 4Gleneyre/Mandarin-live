// Runs one model over the clips and appends results to ../results.jsonl.
// usage: node run.mjs <kind> <model> <nClips> [speed]
import WebSocket from "ws";
import { HttpsProxyAgent } from "https-proxy-agent";
import fs from "node:fs";
const [kind, model, nArg, speedArg] = process.argv.slice(2);
const N = Number(nArg || 20), SPEED = Number(speedArg || 2);
const env = Object.fromEntries(fs.readFileSync("/tmp/feaa/test/.env", "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const AM = fs.readFileSync("/tmp/feaa/am_key", "utf8").trim();
const agent = new HttpsProxyAgent(process.env.HTTPS_PROXY);
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
const clips = fs.readFileSync("/tmp/feaa/bench/clips/refs.tsv", "utf8").trim().split("\n").map((l) => l.split("\t")[0]).slice(0, N).filter((c) => !ONLY || ONLY.includes(c));
const out = (o) => fs.appendFileSync("/tmp/feaa/bench/results.jsonl", JSON.stringify({ kind, model, ...o }) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function amBatch(id) {
  const form = new FormData();
  form.set("file", new Blob([fs.readFileSync(`/tmp/feaa/bench/clips/${id}.wav`)], { type: "audio/wav" }), `${id}.wav`);
  form.set("model", model); form.set("language", "zh"); form.set("response_format", "json");
  const r = await fetch("https://api.allmodels.io/oai/audio/transcriptions", { method: "POST", headers: { authorization: `Bearer ${AM}` }, body: form });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(d).slice(0, 200)}`);
  return d.text ?? "";
}

function amStream(id) {
  const rate = model.startsWith("openai/") ? 24000 : 16000;
  const pcm = fs.readFileSync(`/tmp/feaa/bench/clips/${id}.pcm${rate / 1000}`);
  const q = new URLSearchParams({ model, audio_format: `pcm_${rate}`, language: "zh" });
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://api.allmodels.io/v1/stt?${q}`, { headers: { authorization: `Bearer ${AM}` }, agent });
    const finals = []; let done = false;
    const finish = () => { if (done) return; done = true; try { ws.close(); } catch {} resolve(finals.join("")); };
    const timer = setTimeout(finish, 60000);
    ws.on("open", async () => {
      const frame = rate / 10 * 2;
      for (let i = 0; i < pcm.length; i += frame) { ws.send(pcm.subarray(i, i + frame)); await sleep(100 / SPEED); }
      const sil = Buffer.alloc(frame); for (let i = 0; i < 15; i++) { ws.send(sil); await sleep(100 / SPEED); }
      ws.send(JSON.stringify({ type: "stt.session.close" }));
    });
    ws.on("message", (d, bin) => { if (bin) return; const m = JSON.parse(d.toString());
      if (m.type === "stt.transcript.final" && m.text) finals.push(m.text);
      if (m.type === "stt.error") { clearTimeout(timer); done = true; reject(new Error(JSON.stringify(m).slice(0, 200))); }
      if (m.type === "stt.session.ended") { clearTimeout(timer); finish(); } });
    ws.on("unexpected-response", (req, res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => reject(new Error(`HTTP ${res.statusCode} ${b.slice(0, 200)}`))); });
    ws.on("close", (c, r) => { clearTimeout(timer); if (!done) { done = true; c === 1000 ? resolve(finals.join("")) : reject(new Error(`close ${c} ${r}`)); } });
    ws.on("error", (e) => { if (!done) { done = true; reject(e); } });
  });
}

async function googleToken() {
  const r = await fetch("https://generativelanguage.googleapis.com/v1beta/auth_tokens", { method: "POST", headers: { "x-goog-api-key": env.GEMINI_API_KEY, "content-type": "application/json" }, body: JSON.stringify({ uses: 1, expireTime: new Date(Date.now() + 30 * 60e3).toISOString(), newSessionExpireTime: new Date(Date.now() + 60e3).toISOString() }) });
  const d = await r.json(); if (!d.name) throw new Error("token " + JSON.stringify(d).slice(0, 200)); return d.name;
}

async function geminiLive(id) {
  const tok = await googleToken();
  const pcm = fs.readFileSync(`/tmp/feaa/bench/clips/${id}.pcm16`);
  const setup = model === "gemini-live-1"
    ? { model: `models/${model}`, generationConfig: { responseModalities: ["AUDIO"] }, systemInstruction: { parts: [{ text: "You are a simultaneous interpreter from Mandarin Chinese into English. Say only the English translation of what you hear." }] }, inputAudioTranscription: {}, outputAudioTranscription: {} }
    : { model: `models/${model}`, generationConfig: { responseModalities: ["TEXT"] }, inputAudioTranscription: { languageCodes: ["cmn-Hans-CN"] } };
  return new Promise((resolve, reject) => {
    const ws = new WebSocket("wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=" + encodeURIComponent(tok), { agent });
    let text = ""; let last = 0; let sent = false; let done = false;
    const finish = () => { if (done) return; done = true; try { ws.close(1000); } catch {} resolve(text); };
    ws.on("open", () => ws.send(JSON.stringify({ setup })));
    ws.on("message", async (d) => { const m = JSON.parse(d.toString());
      if (m.setupComplete) {
        for (let i = 0; i < pcm.length; i += 3200) { ws.send(JSON.stringify({ realtimeInput: { audio: { data: pcm.subarray(i, i + 3200).toString("base64"), mimeType: "audio/pcm;rate=16000" } } })); await sleep(100 / SPEED); }
        const sil = Buffer.alloc(3200).toString("base64"); for (let i = 0; i < 20; i++) { ws.send(JSON.stringify({ realtimeInput: { audio: { data: sil, mimeType: "audio/pcm;rate=16000" } } })); await sleep(100 / SPEED); }
        if (model !== "gemini-live-1") ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
        sent = true; last = Date.now();
        const iv = setInterval(() => { if (Date.now() - last > 3500 || Date.now() - last > 20000) { clearInterval(iv); finish(); } }, 250);
        return; }
      const t = m.serverContent?.inputTranscription?.text; if (t) { text += t; last = Date.now(); } });
    ws.on("close", (c, r) => { if (!done) { done = true; c === 1000 || text ? resolve(text) : reject(new Error(`close ${c} ${r}`)); } });
    ws.on("error", (e) => { if (!done) { done = true; reject(e); } });
  });
}

async function openrouter(id) {
  const b64 = fs.readFileSync(`/tmp/feaa/bench/clips/${id}.wav`).toString("base64");
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${env.OPENROUTER_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({ model, temperature: 0, reasoning: { effort: "minimal" }, messages: [{ role: "user", content: [{ type: "text", text: "Transcribe this Mandarin Chinese speech verbatim in Simplified Chinese characters with punctuation. Output only the transcript. If there is no speech, output nothing." }, { type: "input_audio", input_audio: { data: b64, format: "wav" } }] }] }) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(d).slice(0, 200)}`);
  return (d.choices?.[0]?.message?.content ?? "").replace(/\s*\n\s*/g, "");
}

const fn = { "am-batch": amBatch, "am-stream": amStream, "gemini": geminiLive, "openrouter": openrouter }[kind];
for (const id of clips) {
  const t0 = Date.now();
  try { const text = await fn(id); out({ clip: id, text, ms: Date.now() - t0 }); }
  catch (e) { out({ clip: id, error: String(e.message || e), ms: Date.now() - t0 }); if (/insufficient|402|balance/i.test(String(e.message))) { console.log("STOP: balance"); break; } }
}
console.log("done", kind, model);
