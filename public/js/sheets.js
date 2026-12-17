// The model picker and settings, as bottom sheets.
import { EXTRAS, KEYS, TRANSCRIBERS, TRANSLATORS, byId } from "./models.js";
import { saveSettings } from "./settings.js";
import { state, switchTranscriber, toast, rerender, updateModelChip } from "./main.js";
import { signOut } from "./auth.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function openSheet(id) {
  closeSheets();
  $(id).hidden = false;
  $("scrim").hidden = false;
}
export function closeSheets() {
  for (const id of ["models-sheet", "settings-sheet", "session-sheet", "history"]) $(id).hidden = true;
  $("scrim").hidden = true;
}

const head = (title) =>
  `<div class="sheet-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`;

const ownKey = (t) => Boolean(state.settings.keys[t.key]) && (!t.extra || Boolean(state.settings.extras[t.extra]));
const sharedKey = (t) => Boolean(state.serverKeys[t.key]);
const hasKey = (t) => ownKey(t) || sharedKey(t);

function keyFields(keyName, { inline } = {}) {
  const k = KEYS[keyName];
  const extra = Object.entries(EXTRAS).find(([, e]) => e.forKey === keyName);
  return `<label class="field"><span>${esc(k.label)}</span>
      <input type="password" autocomplete="off" spellcheck="false" data-key="${keyName}" value="${esc(state.settings.keys[keyName] ?? "")}" placeholder="${esc(k.placeholder)}" />
      <span class="help">${state.serverKeys[keyName] ? "Optional: leave blank to use the app's shared key. " : ""}Get one at ${esc(k.help)}. Stored only on this device.</span></label>
    ${extra ? `<label class="field"><span>${esc(extra[1].label)}</span><input data-extra="${extra[0]}" value="${esc(state.settings.extras[extra[0]] ?? "")}" placeholder="${esc(extra[1].placeholder)}" autocapitalize="none" spellcheck="false" /></label>` : ""}
    ${inline ? `<button class="btn primary" data-use>Save and use</button>` : ""}`;
}

function bindKeyInputs(root) {
  root.querySelectorAll("[data-key]").forEach((input) => {
    input.onchange = () => {
      state.settings.keys[input.dataset.key] = input.value.trim();
      saveSettings(state.settings);
    };
  });
  root.querySelectorAll("[data-extra]").forEach((input) => {
    input.onchange = () => {
      state.settings.extras[input.dataset.extra] = input.value.trim();
      saveSettings(state.settings);
    };
  });
}

export function openModels(expand) {
  const sheet = $("models-sheet");
  const current = state.settings.transcriber;
  const open = expand ?? (hasKey(byId(current)) ? null : current);
  sheet.innerHTML =
    head("Transcription model") +
    `<p class="muted" style="margin:0 0 12px;font-size:13px">Switch any time, even while listening. Error rates are Mandarin WER from Artificial Analysis.</p>` +
    TRANSCRIBERS.map((t) => {
      const ok = hasKey(t);
      return `<button class="opt ${t.id === current ? "selected" : ""}" data-id="${t.id}">
          <span class="o-name">${esc(t.name)}</span>
          <span class="o-sub">${esc(t.vendor)}${t.wer ? ` · ${t.wer}% WER` : ""}${t.note ? ` · ${esc(t.note)}` : ""}</span>
          <span class="o-badge ${ok ? "ok" : ""}">${ownKey(t) ? "✓ Your key" : sharedKey(t) ? "✓ Ready" : "Needs key"}</span>
        </button>${open === t.id && !ok ? `<div class="key-inline" data-for="${t.id}">${keyFields(t.key, { inline: true })}</div>` : ""}`;
    }).join("") +
    `<p class="muted" style="font-size:12px">Gemini Live 1 translates on its own. Every other model's transcript is translated by ${esc(TRANSLATORS[state.settings.translator].name)} (change in Settings).</p>`;
  bindKeyInputs(sheet);
  sheet.querySelector("[data-close]").onclick = closeSheets;
  sheet.querySelectorAll(".opt").forEach((btn) => {
    btn.onclick = async () => {
      const t = byId(btn.dataset.id);
      if (!hasKey(t)) return openModels(t.id);
      closeSheets();
      await switchTranscriber(t.id);
      toast(`Using ${t.name}`);
    };
  });
  const use = sheet.querySelector("[data-use]");
  if (use)
    use.onclick = async () => {
      sheet.querySelectorAll("input").forEach((i) => i.dispatchEvent(new Event("change")));
      const t = byId(use.closest(".key-inline").dataset.for);
      if (!hasKey(t)) return toast("Fill in the key first.");
      closeSheets();
      await switchTranscriber(t.id);
      updateModelChip();
      toast(`Using ${t.name}`);
    };
  openSheet("models-sheet");
  sheet.querySelector(".key-inline input")?.focus();
}

export function openSettings() {
  const s = state.settings;
  const sheet = $("settings-sheet");
  sheet.innerHTML =
    head("Settings") +
    `<h3>Translation</h3>
     <label class="field"><span>Translate with (for models other than Gemini Live 1)</span>
       <select id="set-translator">${Object.entries(TRANSLATORS).map(([id, t]) => `<option value="${id}" ${s.translator === id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select></label>
     <label class="field"><span>Gemini translation model</span><input id="set-gmodel" value="${esc(s.translatorModels.google)}" autocapitalize="none" spellcheck="false" /></label>
     <label class="field"><span>OpenRouter translation model</span><input id="set-ormodel" value="${esc(s.translatorModels.openrouter)}" autocapitalize="none" spellcheck="false" /></label>
     <label class="field"><span>OpenRouter transcription model (audio-capable)</span><input id="set-orstt" value="${esc(s.openrouterSttModel)}" autocapitalize="none" spellcheck="false" /></label>
     <h3>Display</h3>
     <div class="row"><span>Show pinyin</span><input type="checkbox" id="set-pinyin" ${s.pinyin ? "checked" : ""} /></div>
     <div class="row"><span>Side by side on wide screens</span><input type="checkbox" id="set-side" ${s.sideBySide ? "checked" : ""} /></div>
     <div class="row"><span>Speak the English aloud (Gemini Live 1)</span><input type="checkbox" id="set-speak" ${s.speak ? "checked" : ""} /></div>
     <h3>API keys</h3>
     <p class="muted" style="font-size:13px;margin-top:0">Gemini, OpenRouter, and the AllModels models work without a key here: the app uses its own. Keys you add are saved only in this browser and sent only to that provider (some pass through this app's server, which keeps nothing).</p>
     ${Object.keys(KEYS).map((k) => keyFields(k)).join("")}
     <h3>Audio file</h3>
     <button class="btn" id="set-file">Transcribe an audio file…</button>
     <h3>Account</h3>
     <div class="row"><span>Signed in as <strong>${esc(state.user?.username)}</strong></span><button class="btn small danger" id="set-signout">Sign out</button></div>`;
  bindKeyInputs(sheet);
  sheet.querySelector("[data-close]").onclick = closeSheets;
  const save = () => saveSettings(state.settings);
  $("set-translator").onchange = (e) => ((s.translator = e.target.value), save());
  $("set-gmodel").onchange = (e) => ((s.translatorModels.google = e.target.value.trim() || TRANSLATORS.google.defaultModel), save());
  $("set-ormodel").onchange = (e) => ((s.translatorModels.openrouter = e.target.value.trim() || TRANSLATORS.openrouter.defaultModel), save());
  $("set-orstt").onchange = (e) => ((s.openrouterSttModel = e.target.value.trim() || "google/gemini-3.8-flash"), save());
  $("set-pinyin").onchange = (e) => {
    $("pinyin-toggle").checked = e.target.checked;
    $("pinyin-toggle").dispatchEvent(new Event("change"));
  };
  $("set-side").onchange = (e) => ((s.sideBySide = e.target.checked), save(), rerender());
  $("set-speak").onchange = (e) => ((s.speak = e.target.checked), save());
  $("set-file").onclick = () => (closeSheets(), $("file-input").click());
  $("set-signout").onclick = signOut;
  openSheet("settings-sheet");
}

export function initSheets() {
  $("open-models").onclick = () => openModels();
  $("open-settings").onclick = openSettings;
  $("scrim").onclick = closeSheets;
  document.addEventListener("keydown", (e) => e.key === "Escape" && closeSheets());
}
