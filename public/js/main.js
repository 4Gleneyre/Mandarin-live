// Mandarin Live: the live screen, recording, and wiring of sheets and history.
import { primeAudio, startCapture } from "./audio.js";
import { geminiLiveEngine, geminiTranscribeEngine, openRouterEngine, proxyEngine, relayStreamEngine, translateText } from "./engines.js";
import { byId, TRANSLATORS } from "./models.js";
import { loadSettings, saveSettings } from "./settings.js";
import { openStore, saveSession, sync } from "./store.js";
import { initAuth } from "./auth.js";
import { initSheets, openModels } from "./sheets.js";
import { initHistory, refreshHistory } from "./history.js";
import { speakerColor } from "./speakers.js";
import { pinyinOf, loadPinyin } from "./pinyin.js";

const $ = (id) => document.getElementById(id);
export const state = {
  user: null,
  settings: loadSettings(),
  session: null, // the live session being recorded
  viewing: null, // a past session opened from history
  running: false,
  busy: false,
  serverKeys: {}, // providers the app's own keys cover: {google, openrouter}
};

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
const fmtTime = (d) => new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
// Live transcription sometimes puts spaces between Chinese characters and uses ASCII punctuation; tidy that.
const CJK = "\u3000-\u303f\u4e00-\u9fff\uff00-\uffef";
const FULL = { ",": "，", ".": "。", "?": "？", "!": "！", ":": "：", ";": "；" };
const tidyZh = (s) =>
  s
    .replace(new RegExp(`(?<=[${CJK}])\\s*([,.?!:;])(?![\\d.])\\s*`, "g"), (_, p) => FULL[p])
    .replace(new RegExp(`(?<=[${CJK}0-9])\\s+(?=[${CJK}])|(?<=[${CJK}])\\s+(?=[0-9])`, "g"), "")
    .trim();

export function toast(text, ms = 2600) {
  const t = $("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), ms);
}

export function setStatus(text, kind = "") {
  $("status").textContent = text;
  $("status-dot").className = `dot ${kind}`;
}

export function updateModelChip() {
  $("model-name").textContent = byId(state.settings.transcriber).name;
}

function newSession() {
  return {
    id: uid(),
    title: fmtTime(Date.now()),
    model: byId(state.settings.transcriber).name,
    translator: "",
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    segments: [],
  };
}

/* ---------- rendering ---------- */

const segEls = new Map();
let stickToBottom = true;

function segmentHtml(seg, live, showSpeaker) {
  const zh = tidyZh(seg.zh || "");
  const parts = [];
  if (showSpeaker) parts.push(`<div class="spk">Speaker ${Number(seg.sp)}</div>`);
  if (seg.pending && !zh) parts.push(`<div class="pending">Transcribing…</div>`);
  if (zh || seg.zhPartial)
    parts.push(`<div class="zh">${esc(zh)}${seg.zhPartial ? `<span class="partial">${esc(tidyZh(seg.zhPartial))}</span>` : ""}</div>`);
  if (state.settings.pinyin && zh) parts.push(`<div class="py">${esc(pinyinOf(zh))}</div>`);
  if (seg.en) parts.push(`<div class="en">${esc(seg.en.trim())}</div>`);
  else if (zh && live && seg.translating) parts.push(`<div class="en partial">Translating…</div>`);
  if (seg.error) parts.push(`<div class="meta">${esc(seg.error)}</div>`);
  return parts.join("");
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function render() {
  const main = $("transcript");
  const session = state.viewing ?? state.session;
  const segs = (session?.segments ?? []).filter((s) => !s.drop);
  main.classList.toggle("side", state.settings.sideBySide);
  $("empty").hidden = segs.length > 0;
  $("viewing-bar").hidden = !state.viewing;
  if (state.viewing) $("viewing-title").textContent = state.viewing.title;
  for (const [id, el] of segEls) if (!segs.find((s) => s.id === id)) (el.remove(), segEls.delete(id));
  for (const seg of segs) renderSegment(seg, !state.viewing);
  if (stickToBottom) main.scrollTop = main.scrollHeight;
}

function renderSegment(seg, live) {
  $("empty").hidden = true;
  let el = segEls.get(seg.id);
  if (!el) {
    el = document.createElement("div");
    // A line can belong before ones already shown (a phrase split by speaker after the next one began).
    const segs = shownSegments();
    const next = segs.slice(segs.indexOf(seg) + 1).find((s) => segEls.has(s.id));
    $("transcript").insertBefore(el, next ? segEls.get(next.id) : null);
    segEls.set(seg.id, el);
  }
  paint(seg, el, live);
  if (stickToBottom) $("transcript").scrollTop = $("transcript").scrollHeight;
}

const shownSegments = () => ((state.viewing ?? state.session)?.segments ?? []).filter((s) => !s.drop);

/** Draws one line. Its speaker is named only where the speaker changes; the colored edge marks every line. */
function paint(seg, el, live, prev = previousShown(seg)) {
  const showSpeaker = Boolean(seg.sp) && prev?.sp !== seg.sp;
  const html = segmentHtml(seg, live, showSpeaker);
  if (el.innerHTML !== html) el.innerHTML = html;
  el.className = `seg${seg.sp ? " by-speaker" : ""}${showSpeaker ? " new-speaker" : ""}`;
  if (seg.sp) el.style.setProperty("--spk", `var(--spk${speakerColor(seg.sp)})`);
}

function previousShown(seg) {
  const all = (state.viewing ?? state.session)?.segments ?? [];
  for (let i = all.lastIndexOf(seg) - 1; i >= 0; i--) if (!all[i].drop) return all[i];
  return null;
}

/** After a line is added, dropped, or changes speaker, the one after it may need its name shown or hidden. */
function repaintNext(seg) {
  const all = (state.viewing ?? state.session)?.segments ?? [];
  const next = all.slice(all.lastIndexOf(seg) + 1).find((s) => !s.drop);
  const el = next && segEls.get(next.id);
  if (el) paint(next, el, !state.viewing);
}

/* ---------- the sink engines write into ---------- */

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => persist(), 1500);
}
function persist() {
  const s = state.session;
  if (!s || !s.segments.some((x) => x.zh || x.en)) return;
  const clean = { ...s, segments: s.segments.filter((x) => !x.drop && (x.zh || x.en)).map(({ id, zh, en, t, m, sp }) => ({ id, zh: tidyZh(zh || ""), en: (en || "").trim(), t, m, ...(sp ? { sp } : {}) })) };
  saveSession(clean).then(() => refreshHistory());
}

function makeSink(session, modelName) {
  const find = (id) => session.segments.find((s) => s.id === id);
  return {
    /** Adds a line at the end, or right after the line `after`. */
    begin(meta, after) {
      const seg = { id: uid(), zh: "", en: "", t: Date.now(), m: modelName, ...meta };
      const at = after ? session.segments.findIndex((s) => s.id === after) + 1 : 0;
      if (at) session.segments.splice(at, 0, seg);
      else session.segments.push(seg);
      if (state.session === session && !state.viewing) (renderSegment(seg, true), repaintNext(seg));
      return seg.id;
    },
    update(id, patch) {
      const seg = find(id);
      if (!seg) return;
      const regroups = Boolean(patch.drop) || ("sp" in patch && patch.sp !== seg.sp);
      Object.assign(seg, patch);
      const showing = state.session === session && !state.viewing;
      if (patch.drop) segEls.get(id)?.remove(), segEls.delete(id);
      else if (showing) renderSegment(seg, true);
      if (regroups && showing) repaintNext(seg);
      if (patch.drop) session.segments.splice(session.segments.indexOf(seg), 1);
      scheduleSave();
    },
    append(id, field, text) {
      const seg = find(id);
      if (!seg) return;
      seg[field] = (seg[field] || "") + text;
      if (state.session === session && !state.viewing) renderSegment(seg, true);
      scheduleSave();
    },
    status: (text) => setStatus(text, "busy"),
    error(message) {
      setStatus(message, "err");
      toast(message, 5000);
    },
  };
}

async function translateSegment(session, sink, id) {
  const seg = session.segments.find((s) => s.id === id);
  if (!seg?.zh) return;
  const s = state.settings;
  const engine = s.translator;
  seg.translating = true;
  sink.update(id, {});
  const idx = session.segments.indexOf(seg);
  const context = session.segments.slice(Math.max(0, idx - 3), idx).filter((x) => x.zh).map((x) => tidyZh(x.zh));
  try {
    const key = s.keys[TRANSLATORS[engine].key] || "";
    if (!key && !state.serverKeys[TRANSLATORS[engine].key]) throw new Error(`Add a ${TRANSLATORS[engine].name} key in settings to translate.`);
    const en = await translateText({ engine, model: s.translatorModels[engine], key, zh: tidyZh(seg.zh), context });
    sink.update(id, { en, translating: false });
  } catch (error) {
    sink.update(id, { translating: false, error: error.message });
    sink.error(error.message);
  }
}

/* ---------- recording ---------- */

let capture = null;
let engine = null;

function buildEngine(session) {
  const s = state.settings;
  const t = byId(s.transcriber);
  // The person's own key if they entered one, else the app's shared key through the server ("").
  const hasOwnKey = Boolean(s.keys[t.key] && (!t.extra || s.extras[t.extra]));
  if (!hasOwnKey && !state.serverKeys[t.key]) {
    if (s.keys[t.key] && t.extra === "azureEndpoint") throw new Error("Add your Azure resource name for MAI-Transcribe.");
    throw new Error(`Add your ${t.vendor} key to use ${t.name}.`);
  }
  const key = hasOwnKey ? s.keys[t.key] : "";
  const sink = makeSink(session, t.name);
  const translate = (id) => translateSegment(session, sink, id);
  if (t.kind === "gemini-live") return geminiLiveEngine({ key, model: t.model, speak: s.speak, sink });
  if (t.kind === "gemini-transcribe") return geminiTranscribeEngine({ key, model: t.model, sink, translate });
  if (t.kind === "openrouter") return openRouterEngine({ key, model: s.openrouterSttModel, sink, translate });
  if (t.kind === "relay-stream") return relayStreamEngine({ model: t.model, speakers: t.speakers, speakerBase: Math.max(0, ...session.segments.map((x) => x.sp || 0)), sink, translate });
  return proxyEngine({ transcriber: t, key, extras: s.extras, sink, translate });
}

export async function startListening(file) {
  if (state.running || state.busy) return;
  const audioCtx = primeAudio();
  if (state.viewing) closeViewing();
  state.busy = true;
  $("mic-btn").classList.add("busy");
  setStatus("Connecting…", "busy");
  try {
    if (!state.session) state.session = newSession();
    const t = byId(state.settings.transcriber);
    if (!state.session.model.split(" + ").includes(t.name)) state.session.model += ` + ${t.name}`;
    engine = buildEngine(state.session);
    state.session.translator = engine.translatesItself ? t.name : TRANSLATORS[state.settings.translator].name;
    await engine.start();
    const level = $("mic-level");
    capture = await startCapture({
      file,
      ctx: audioCtx,
      rate: engine.sampleRate || 16000,
      onFrame(frame, rms) {
        engine?.push(frame, rms);
        level.style.transform = `scale(${1 + Math.min(0.35, rms * 6)})`;
      },
    });
    capture.done.then((why) => why === "ended" && stopListening());
    state.running = true;
    $("mic-btn").classList.add("on");
    $("mic-btn").setAttribute("aria-label", "Stop listening");
    setStatus(file ? `Transcribing ${file.name || "file"} with ${t.name}` : `Listening · ${t.name}`, "on");
    navigator.wakeLock?.request("screen").then((l) => (state.wakeLock = l)).catch(() => {});
  } catch (error) {
    audioCtx.close().catch(() => {});
    await engine?.stop().catch(() => {});
    engine = null;
    const message = error?.name === "NotAllowedError" ? "Microphone access was blocked. Allow it in your browser settings." : error.message;
    setStatus(message, "err");
    toast(message, 5000);
    if (/key|Azure/.test(message)) openModels();
  } finally {
    state.busy = false;
    $("mic-btn").classList.remove("busy");
  }
}

export async function stopListening() {
  if (!state.running) return;
  state.running = false;
  state.busy = true;
  $("mic-btn").classList.remove("on");
  $("mic-btn").setAttribute("aria-label", "Start listening");
  setStatus("Finishing…", "busy");
  const c = capture;
  const e = engine;
  capture = null;
  engine = null;
  await c?.stop();
  await e?.stop().catch(() => {});
  state.wakeLock?.release?.().catch(() => {});
  state.busy = false;
  persist();
  setStatus("Stopped", "");
}

/** Switching models mid-use keeps the same session going. */
export async function switchTranscriber(id) {
  if (state.settings.transcriber === id) return;
  const wasRunning = state.running;
  if (wasRunning) await stopListening();
  state.settings.transcriber = id;
  saveSettings(state.settings);
  updateModelChip();
  if (wasRunning) await startListening();
  else setStatus(`Ready · ${byId(id).name}`);
}

export function startNewSession() {
  if (state.running) return toast("Stop listening first.");
  persist();
  state.session = null;
  closeViewing();
  segEls.forEach((el) => el.remove());
  segEls.clear();
  render();
  setStatus("Ready");
}

export function openViewing(session) {
  state.viewing = session;
  segEls.forEach((el) => el.remove());
  segEls.clear();
  stickToBottom = false;
  render();
  $("transcript").scrollTop = 0;
}

export function closeViewing() {
  if (!state.viewing) return;
  state.viewing = null;
  segEls.forEach((el) => el.remove());
  segEls.clear();
  stickToBottom = true;
  render();
}

export function currentForCopy() {
  return state.viewing ?? state.session;
}

export function rerender() {
  segEls.forEach((el) => el.remove());
  segEls.clear();
  render();
}

/* ---------- start-up ---------- */

function wire() {
  $("mic-btn").onclick = () => (state.running ? stopListening() : startListening());
  $("clear-btn").onclick = startNewSession;
  $("back-live").onclick = closeViewing;
  const main = $("transcript");
  main.addEventListener("scroll", () => {
    stickToBottom = main.scrollHeight - main.scrollTop - main.clientHeight < 60;
    $("jump").hidden = stickToBottom || !!state.viewing;
  });
  $("jump").onclick = () => {
    stickToBottom = true;
    main.scrollTop = main.scrollHeight;
    $("jump").hidden = true;
  };
  $("pinyin-toggle").checked = state.settings.pinyin;
  $("pinyin-toggle").onchange = async (e) => {
    state.settings.pinyin = e.target.checked;
    saveSettings(state.settings);
    if (state.settings.pinyin) await loadPinyin();
    rerender();
  };
  $("file-input").onchange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) startListening(file);
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.user) sync().then((c) => c && refreshHistory()).catch(() => {});
  });
}

async function onSignedIn(user, serverKeys = {}) {
  state.user = user;
  state.serverKeys = serverKeys;
  await openStore(user.id);
  $("auth").hidden = true;
  $("app").hidden = false;
  updateModelChip();
  if (state.settings.pinyin) loadPinyin().then(rerender);
  render();
  await refreshHistory();
  sync().then((changed) => changed && refreshHistory()).catch(() => {});
}

wire();
initSheets();
initHistory();
initAuth({ onSignedIn });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
