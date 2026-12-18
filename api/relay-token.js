// POST {model}: a 60-second token for the streaming relay (Cloudflare Worker), signed with the
// secret the Worker shares. Signed-in users only; the AllModels key itself stays on the Worker.
import { createHmac, randomBytes } from "node:crypto";
import { currentUser, json, sameOrigin } from "./_lib.js";

// Streaming models the relay may open, and the audio each takes.
const STREAMING = {
  "elevenlabs/scribe-v3-live": "pcm_16000",
  "qwen/qwen3-asr-flash-realtime": "pcm_16000",
  "soniox/stt-rt-v6": "pcm_16000",
  "openai/gpt-live-transcribe": "pcm_24000",
  "azure/mai-transcribe-2-streaming": "pcm_16000",
};

const b64url = (buf) => Buffer.from(buf).toString("base64url");

export async function POST(request) {
  if (!sameOrigin(request)) return json({ error: "Cross-site request refused." }, 403);
  const user = await currentUser(request);
  if (!user) return json({ error: "Sign in first." }, 401);
  const secret = process.env.RELAY_SECRET;
  const relay = process.env.RELAY_URL;
  if (!secret || !relay) return json({ error: "Streaming isn't set up on this server." }, 503);
  const body = await request.json().catch(() => ({}));
  const format = Object.hasOwn(STREAMING, body?.model) ? STREAMING[body.model] : null;
  if (!format) return json({ error: "That model doesn't stream." }, 400);
  if (body.model === "azure/mai-transcribe-2-streaming" && process.env.AZURE_STREAMING_ENABLED !== "true") {
    return json({ error: "Azure streaming is unavailable." }, 503);
  }
  const payload = b64url(
    JSON.stringify({ u: user.id, m: body.model, f: format, exp: Math.floor(Date.now() / 1000) + 60, n: randomBytes(8).toString("hex") }),
  );
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  const wss = relay.replace(/^http/, "ws").replace(/\/+$/, "");
  return json({ url: `${wss}/stt?token=${payload}.${signature}`, sampleRate: Number(format.slice(4)) });
}
