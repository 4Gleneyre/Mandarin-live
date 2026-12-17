// The transcription models the picker offers, and the keys each needs.
// wer: Mandarin word error rate on Artificial Analysis' speech-to-text leaderboard (Dec 2026).

export const KEYS = {
  google: { label: "Google Gemini API key", help: "aistudio.google.com/apikey", placeholder: "AIza…" },
  openrouter: { label: "OpenRouter API key", help: "openrouter.ai/keys", placeholder: "sk-or-…" },
  elevenlabs: { label: "ElevenLabs API key", help: "elevenlabs.io/app/settings/api-keys", placeholder: "sk_…" },
  azure: { label: "Azure Speech key", help: "Azure portal › your Speech / Foundry resource › Keys", placeholder: "" },
  mistral: { label: "Mistral API key", help: "console.mistral.ai/api-keys", placeholder: "" },
  xai: { label: "xAI (Grok) API key", help: "console.x.ai", placeholder: "xai-…" },
  openai: { label: "OpenAI API key", help: "platform.openai.com/api-keys", placeholder: "sk-…" },
  alibaba: { label: "Alibaba Model Studio API key", help: "modelstudio.console.alibabacloud.com (Singapore region)", placeholder: "sk-…" },
};

/** Extra settings some providers need beside their key. */
export const EXTRAS = {
  azureEndpoint: { label: "Azure resource name or endpoint", placeholder: "my-speech (eastus, westeurope, southeastasia…)", forKey: "azure" },
  alibabaWorkspace: { label: "Alibaba workspace ID (optional)", placeholder: "ws-…", forKey: "alibaba" },
};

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
  {
    id: "alibaba-fun-asr",
    name: "Alibaba Fun-ASR Flash",
    vendor: "Alibaba",
    kind: "proxy",
    provider: "alibaba",
    model: "fun-asr-flash-2026-06-15",
    key: "alibaba",
    wer: 1.67,
    note: "Same Fun-ASR family as Fun-Realtime-ASR (1.67%), via its REST API.",
  },
  {
    id: "elevenlabs-scribe-v3",
    name: "ElevenLabs Scribe v3",
    vendor: "ElevenLabs",
    kind: "proxy",
    provider: "elevenlabs",
    model: "scribe_v3",
    key: "elevenlabs",
    wer: 1.87,
  },
  {
    id: "mai-transcribe-2.5",
    name: "Microsoft MAI-Transcribe-2.5",
    vendor: "Microsoft",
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
    vendor: "Mistral",
    kind: "proxy",
    provider: "mistral",
    model: "voxtral-small-transcribe-3-0",
    key: "mistral",
    wer: 1.93,
  },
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
    id: "grok-voice-transcribe-2",
    name: "Grok Voice Transcribe 2.0",
    vendor: "xAI",
    kind: "proxy",
    provider: "xai",
    model: "grok-voice-transcribe-2.0",
    key: "xai",
    wer: 2.23,
  },
  {
    id: "gpt-transcribe",
    name: "OpenAI GPT Transcribe",
    vendor: "OpenAI",
    kind: "proxy",
    provider: "openai",
    model: "gpt-transcribe",
    key: "openai",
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
];

export const byId = (id) => TRANSCRIBERS.find((t) => t.id === id) ?? TRANSCRIBERS[0];

export const TRANSLATORS = {
  openrouter: { name: "OpenRouter", key: "openrouter", defaultModel: "google/gemini-3.5-flash-lite" },
  google: { name: "Gemini (Google key)", key: "google", defaultModel: "gemini-3.5-flash-lite" },
};
