// The transcription models the picker offers, and the keys each needs.
// wer: Mandarin word error rate on Artificial Analysis' speech-to-text leaderboard (Dec 2026).

export const KEYS = {
  google: { label: "Google Gemini API key", help: "aistudio.google.com/apikey", placeholder: "AIza…" },
  openrouter: { label: "OpenRouter API key", help: "openrouter.ai/keys", placeholder: "sk-or-…" },
  azure: { label: "Azure Speech key", help: "Azure portal › Speech / Foundry resource › Keys and Endpoint", placeholder: "" },
  allmodels: { label: "AllModels API key", help: "dash.allmodels.io/api-keys", placeholder: "sk_live_…" },
};

/** Extra settings some providers need beside their key. */
export const EXTRAS = {
  azureEndpoint: { label: "Azure Speech resource name or endpoint", placeholder: "https://my-speech.cognitiveservices.azure.com", forKey: "azure" },
};

const viaAllModels = (id, name, vendor, model, extra = {}) => ({
  id,
  name,
  vendor,
  kind: "proxy",
  provider: "allmodels",
  model,
  key: "allmodels",
  ...extra,
});

const streamViaAllModels = (id, name, vendor, model, extra = {}) => ({
  id,
  name,
  vendor,
  kind: "relay-stream",
  model,
  key: "allmodels",
  note: "Live stream.",
  ...extra,
});

export const TRANSCRIBERS = [
  streamViaAllModels("am-scribe-v3-live", "ElevenLabs Scribe v3 Live", "ElevenLabs via AllModels", "elevenlabs/scribe-v3-live", { wer: 1.87, note: "Live stream. Most accurate in our Mandarin test (0.9% CER)." }),
  {
    id: "gemini-transcribe-live-1",
    name: "Gemini Transcribe 1 (Live)",
    vendor: "Google",
    kind: "gemini-transcribe",
    model: "gemini-transcribe-live-1",
    key: "google",
    wer: 2.14,
    note: "Live stream: words appear as they are spoken.",
  },
  {
    id: "gemini-live-1",
    name: "Gemini Live 1",
    vendor: "Google",
    kind: "gemini-live",
    model: "gemini-live-1",
    key: "google",
    note: "Translates on its own, but text appears only after each pause.",
  },
  streamViaAllModels("am-soniox-rt-v6", "Soniox v6 Realtime", "Soniox via AllModels", "soniox/stt-rt-v6"),
  streamViaAllModels("am-qwen3-asr-rt", "Qwen3 ASR Flash Realtime", "Alibaba Qwen via AllModels", "qwen/qwen3-asr-flash-realtime"),
  streamViaAllModels("am-gpt-live-transcribe", "OpenAI GPT Live Transcribe", "OpenAI via AllModels", "openai/gpt-live-transcribe"),
  viaAllModels("am-gemini-3.5-transcribe", "Gemini 3.5 Transcribe", "Google via AllModels", "gemini/gemini-3-5-transcribe", { note: "After each pause." }),
  {
    id: "mai-transcribe-2-streaming",
    name: "Microsoft MAI-Transcribe-2 Streaming",
    vendor: "Microsoft Azure",
    kind: "relay-stream",
    model: "azure/mai-transcribe-2-streaming",
    key: "azureStream",
    sharedOnly: true,
    note: "Live stream. Text appears while you speak.",
  },
  {
    id: "mai-transcribe-2.5",
    name: "Microsoft MAI-Transcribe-2.5",
    vendor: "Microsoft Azure",
    kind: "proxy",
    provider: "azure-mai",
    model: "MAI-Transcribe-2.5",
    key: "azure",
    extra: "azureEndpoint",
    note: "Transcribes after each pause.",
  },
];

export const byId = (id) => TRANSCRIBERS.find((t) => t.id === id) ?? TRANSCRIBERS[0];

export const TRANSLATORS = {
  openrouter: { name: "OpenRouter", key: "openrouter", defaultModel: "google/gemini-3.5-flash-lite" },
  google: { name: "Gemini (Google key)", key: "google", defaultModel: "gemini-3.5-flash-lite" },
};
