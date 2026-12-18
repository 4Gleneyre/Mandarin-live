// Transcription proxy for providers whose APIs browsers can't call directly.
// POST {provider, model, audio: base64 WAV (16 kHz mono), endpoint?, workspace?}
// with the user's own provider key in the x-provider-key header. Nothing is stored.
import { currentUser, json, sameOrigin, SERVER_KEYS, SHARED_AZURE_SPEECH } from "./_lib.js";

const MAX_AUDIO_BYTES = 3_000_000; // ~90 s of 16 kHz mono WAV

const wavFile = (bytes) => new Blob([bytes], { type: "audio/wav" });

async function readError(response) {
  const text = await response.text().catch(() => "");
  try {
    const data = JSON.parse(text);
    const message =
      data?.error?.message ?? data?.detail?.message ?? data?.message ?? data?.detail ?? data?.error ?? text;
    return typeof message === "string" ? message : JSON.stringify(message);
  } catch {
    return text.slice(0, 300) || response.statusText;
  }
}

const PROVIDERS = {
  // AllModels: one key for Scribe, GPT Transcribe, Grok, Qwen, Soniox, and Gemini transcription.
  async allmodels({ key, model, bytes }) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(model)) return { status: 400, error: "Bad model name." };
    const form = new FormData();
    form.append("file", wavFile(bytes), "clip.wav");
    form.append("model", model);
    form.append("language", "zh");
    form.append("response_format", "json");
    const r = await fetch("https://api.allmodels.io/oai/audio/transcriptions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: form,
    });
    if (!r.ok) return { status: r.status, error: await readError(r) };
    return { text: (await r.json()).text ?? "" };
  },

  // Any audio-capable OpenRouter model; the only provider that can use the app's shared key.
  async openrouter({ key, model, bytes }) {
    if (!/^[\w./:-]{2,100}$/.test(model)) return { status: 400, error: "Bad model name." };
    const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "X-Title": "Mandarin Live" },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 1500,
        reasoning: { effort: "minimal" },
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Transcribe this Mandarin Chinese speech verbatim in Simplified Chinese characters with punctuation. Output only the transcript. If there is no speech, output nothing.",
              },
              { type: "input_audio", input_audio: { data: Buffer.from(bytes).toString("base64"), format: "wav" } },
            ],
          },
        ],
      }),
    });
    if (!r.ok) return { status: r.status, error: await readError(r) };
    const data = await r.json();
    return { text: String(data.choices?.[0]?.message?.content ?? "").replace(/\s*\n\s*/g, "") };
  },

  async elevenlabs({ key, model, bytes }) {
    const form = new FormData();
    form.append("model_id", model || "scribe_v3");
    form.append("language_code", "zho");
    form.append("tag_audio_events", "false");
    form.append("file", wavFile(bytes), "clip.wav");
    const r = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: { "xi-api-key": key },
      body: form,
    });
    if (!r.ok) return { status: r.status, error: await readError(r) };
    return { text: (await r.json()).text ?? "" };
  },

  async "azure-mai"({ key, bytes, endpoint }) {
    const raw = String(endpoint || "").trim().replace(/\/+$/, "");
    let base;
    if (/^[a-z0-9-]{2,64}$/i.test(raw)) base = `https://${raw}.cognitiveservices.azure.com`;
    else if (/^https:\/\/[a-z0-9-]+\.(cognitive\.microsoft\.com|services\.ai\.azure\.com|cognitiveservices\.azure\.com)$/i.test(raw))
      base = raw;
    else return { status: 400, error: "Set your Azure Speech resource name (or its https endpoint) in settings." };
    const form = new FormData();
    form.append("audio", wavFile(bytes), "clip.wav");
    form.append(
      "definition",
      JSON.stringify({ enhancedMode: { enabled: true, model: "MAI-Transcribe-2.5" } }),
    );
    const r = await fetch(`${base}/speechtotext/transcriptions:transcribe?api-version=2025-10-15`, {
      method: "POST",
      headers: { "Ocp-Apim-Subscription-Key": key },
      body: form,
    });
    if (!r.ok) return { status: r.status, error: await readError(r) };
    const data = await r.json();
    return { text: data.combinedPhrases?.map((p) => p.text).join("") ?? "" };
  },

  async mistral({ key, model, bytes }) {
    const form = new FormData();
    form.append("model", model || "voxtral-small-transcribe-3-0");
    form.append("language", "zh");
    form.append("file", wavFile(bytes), "clip.wav");
    const r = await fetch("https://api.mistral.ai/v1/audio/transcriptions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: form,
    });
    if (!r.ok) return { status: r.status, error: await readError(r) };
    return { text: (await r.json()).text ?? "" };
  },

  async xai({ key, model, bytes }) {
    const form = new FormData();
    form.append("model", model || "grok-voice-transcribe-2.0");
    form.append("language", "zh");
    form.append("file", wavFile(bytes), "clip.wav"); // must be the last field
    const r = await fetch("https://api.grok.com/v1/stt", {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: form,
    });
    if (!r.ok) return { status: r.status, error: await readError(r) };
    return { text: (await r.json()).text ?? "" };
  },

  async openai({ key, model, bytes }) {
    const form = new FormData();
    form.append("model", model || "gpt-transcribe");
    form.append("languages[]", "zh-cn");
    form.append("response_format", "json");
    form.append("file", wavFile(bytes), "clip.wav");
    const r = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: form,
    });
    if (!r.ok) return { status: r.status, error: await readError(r) };
    return { text: (await r.json()).text ?? "" };
  },

  async alibaba({ key, model, bytes, workspace }) {
    const ws = String(workspace || "").trim();
    if (ws && !/^[\w-]{2,64}$/.test(ws)) return { status: 400, error: "That Alibaba workspace ID doesn't look right." };
    const host = ws ? `${ws}.ap-southeast-1.maas.aliyuncs.com` : "dashscope-intl.aliyuncs.com";
    const b64 = Buffer.from(bytes).toString("base64");
    const r = await fetch(`https://${host}/api/v1/services/aigc/multimodal-generation/generation`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "X-DashScope-SSE": "disable" },
      body: JSON.stringify({
        model: model || "fun-asr-flash-2026-06-15",
        input: {
          messages: [
            { role: "user", content: [{ type: "input_audio", input_audio: { data: `data:audio/wav;base64,${b64}` } }] },
          ],
        },
        parameters: { format: "wav", sample_rate: "16000", language_hints: ["zh"] },
      }),
    });
    if (!r.ok) return { status: r.status, error: await readError(r) };
    const data = await r.json();
    const content = data.output?.choices?.[0]?.message?.content;
    const text =
      data.output?.text ??
      (Array.isArray(content) ? content.map((c) => c.text ?? "").join("") : typeof content === "string" ? content : "");
    return { text };
  },
};

export async function POST(request) {
  if (!sameOrigin(request)) return json({ error: "Cross-site request refused." }, 403);
  const user = await currentUser(request);
  if (!user) return json({ error: "Sign in first." }, 401);
  const body = await request.json().catch(() => null);
  const run = body && PROVIDERS[body.provider];
  if (!run) return json({ error: "Unknown provider." }, 400);
  let key = request.headers.get("x-provider-key")?.trim();
  let endpoint = body.endpoint;
  if (!key && body.provider === "azure-mai") {
    endpoint = SHARED_AZURE_SPEECH.resource;
    if (/^[a-z0-9-]{2,64}$/i.test(endpoint)) key = SHARED_AZURE_SPEECH.key;
  } else if (!key) {
    key = SERVER_KEYS[body.provider];
  }
  if (!key) return json({ error: "Add this provider's API key in settings." }, 400);
  const bytes = Buffer.from(String(body.audio ?? ""), "base64");
  if (bytes.length < 1000) return json({ text: "" });
  if (bytes.length > MAX_AUDIO_BYTES) return json({ error: "Audio clip too long." }, 413);
  try {
    const started = Date.now();
    const result = await run({ key, model: String(body.model ?? ""), bytes, endpoint, workspace: body.workspace });
    if (result.error) return json({ error: `${body.provider}: ${result.error}` }, result.status >= 400 ? result.status : 502);
    return json({ text: String(result.text ?? "").trim(), ms: Date.now() - started });
  } catch (error) {
    const message = error instanceof Error ? error.message : "request failed";
    if (/fetch failed|ENOTFOUND|getaddrinfo/i.test(message + (error?.cause?.code ?? "")))
      return json({ error: `${body.provider}: couldn't reach the provider. Check the endpoint or resource name in settings.` }, 502);
    return json({ error: `${body.provider}: ${message}` }, 502);
  }
}
