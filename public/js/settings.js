// Settings and API keys, kept only in this browser (localStorage).
import { TRANSLATORS } from "./models.js";

const KEY = "mandarin-live:settings";

const DEFAULTS = {
  transcriber: "gemini-transcribe-live-1",
  keys: {},
  extras: { azureEndpoint: "", alibabaWorkspace: "" },
  translator: "openrouter",
  translatorModels: { google: TRANSLATORS.google.defaultModel, openrouter: TRANSLATORS.openrouter.defaultModel },
  openrouterSttModel: "google/gemini-3.8-flash",
  pinyin: false,
  speak: false,
  sideBySide: true,
};

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      ...DEFAULTS,
      ...saved,
      keys: { ...saved.keys },
      extras: { ...DEFAULTS.extras, ...saved.extras },
      translatorModels: { ...DEFAULTS.translatorModels, ...saved.translatorModels },
    };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export function saveSettings(settings) {
  localStorage.setItem(KEY, JSON.stringify(settings));
}
