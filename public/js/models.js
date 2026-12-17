// The transcription models the picker offers, and the keys each needs.
// wer: Mandarin word error rate on Artificial Analysis' speech-to-text leaderboard (Dec 2026).

export const KEYS = {
  google: { label: "Google Gemini API key", help: "aistudio.google.com/apikey", placeholder: "AIza…" },
  openrouter: { label: "OpenRouter API key", help: "openrouter.ai/keys", placeholder: "sk-or-…" },
  allmodels: { label: "AllModels API key", help: "dash.allmodels.io/api-keys", placeholder: "sk_live_…" },
  azure: { label: "Azure Speech key", help: "Azure portal › your Speech / Foundry resource › Keys", placeholder: "" },
  mistral: { label: "Mistral API key", help: "console.mistral.ai/api-keys", placeholder: "" },
  alibaba: { label: "Alibaba Model Studio API key", help: "modelstudio.console.alibabacloud.com (Singapore region)", placeholder: "sk-…" },
};

/** Extra settings some providers need beside their key. */
export const EXTRAS = {
  azureEndpoint: { label: "Azure resource name or endpoint", placeholder: "my-speech (eastus, westeurope, southeastasia…)", forKey: "azure" },
  alibabaWorkspace: { label: "Alibaba workspace ID (optional)", placeholder: "ws-…", forKey: "alibaba" },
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

export const TRANSCRIBERS = [
  {
    id: "gemini-live-1",
    name: "Gemini Live 1",
    vendor: "Google",
    kind: "gemini-live",
    model: "gemini-live-1",
    key: "google",
    note: "Live stream. Hears Mandarin and speaks English in one model, so it translates too.",
  },
  viaAllModels("am-scribe-v3", "ElevenLabs Scribe v3", "ElevenLabs via AllModels", "elevenlabs/scribe-v3", { wer: 1.87 }),
  viaAllModels("am-grok-stt", "Grok STT", "xAI via AllModels", "xai/grok-stt", { wer: 2.23, note: "Fastest in tests." }),
  viaAllModels("am-gemini-3.5-transcribe", "Gemini 3.5 Transcribe", "Google via AllModels", "gemini/gemini-3-5-transcribe"),
  viaAllModels("am-gpt-transcribe", "OpenAI GPT Transcribe", "OpenAI via AllModels", "openai/gpt-transcribe"),
  viaAllModels("am-qwen3-asr", "Qwen3 ASR Flash", "Alibaba Qwen via AllModels", "qwen/qwen3-asr-flash"),
  viaAllModels("am-soniox-v6", "Soniox v6", "Soniox via AllModels", "soniox/stt-async-v6"),
  {
    id: "gemini-transcribe-live-1",
    name: "Gemini Transcribe 1 (Live)",
    vendor: "Google",
    kind: "gemini-transcribe",
    model: "gemini-transcribe-live-1",
    key: "google",
    wer: 2.14,
    note: "Live stream.",
  },
  {
    id: "openrouter-audio",
    name: "OpenRouter audio model",
    vendor: "OpenRouter",
    kind: "openrouter",
    model: "google/gemini-3.8-flash",
    key: "openrouter",
    note: "Any audio-capable OpenRouter model (editable in settings).",
  },
  {
    id: "mai-transcribe-2.5",
    name: "Microsoft MAI-Transcribe-2.5",
    vendor: "Microsoft (your key)",
    kind: "proxy",
    provider: "azure-mai",
    model: "MAI-Transcribe-2.5",
    key: "azure",
    extra: "azureEndpoint",
    wer: 1.88,
  },
  {
    id: "voxtral-small-transcribe-3",
    name: "Mistral Voxtral Small Transcribe 3",
    vendor: "Mistral (your key)",
    kind: "proxy",
    provider: "mistral",
    model: "voxtral-small-transcribe-3-0",
    key: "mistral",
    wer: 1.93,
  },
  {
    id: "alibaba-fun-asr",
    name: "Alibaba Fun-ASR Flash",
    vendor: "Alibaba (your key)",
    kind: "proxy",
    provider: "alibaba",
    model: "fun-asr-flash-2026-06-15",
    key: "alibaba",
    wer: 1.67,
    note: "Same Fun-ASR family as Fun-Realtime-ASR (1.67%), via its REST API.",
  },
];

export const byId = (id) => TRANSCRIBERS.find((t) => t.id === id) ?? TRANSCRIBERS[0];

export const TRANSLATORS = {
  openrouter: { name: "OpenRouter", key: "openrouter", defaultModel: "google/gemini-3.5-flash-lite" },
  google: { name: "Gemini (Google key)", key: "google", defaultModel: "gemini-3.5-flash-lite" },
};
