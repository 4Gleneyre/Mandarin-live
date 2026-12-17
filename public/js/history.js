// The drawer of past sessions, and each session's actions.
import { allLocal, deleteSession, loadSession, saveSession, sessionText } from "./store.js";
import { state, openViewing, closeViewing, toast, currentForCopy, startNewSession } from "./main.js";
import { openSheet, closeSheets } from "./sheets.js";
import { pinyinOf } from "./pinyin.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const when = (d) => new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

let sessions = [];

export async function refreshHistory() {
  if (!state.user) return;
  sessions = await allLocal();
  renderList();
}

function renderList() {
  const q = $("history-search").value.trim().toLowerCase();
  const shown = sessions.filter(
    (s) =>
      !q ||
      s.title.toLowerCase().includes(q) ||
      (s.segments ?? []).some((x) => (x.zh ?? "").includes(q) || (x.en ?? "").toLowerCase().includes(q)) ||
      (s.preview ?? "").toLowerCase().includes(q),
  );
  const activeId = state.viewing?.id ?? state.session?.id;
  $("history-list").innerHTML = shown.length
    ? shown
        .map((s) => {
          const first = s.segments?.find((x) => x.en || x.zh);
          const preview = first ? first.en || first.zh : s.preview || "";
          const count = s.segments ? s.segments.length : s.count ?? 0;
          return `<li><button data-id="${esc(s.id)}" class="${s.id === activeId ? "current" : ""}">
            <span class="h-title">${esc(s.title)}</span>
            <span class="h-sub">${esc(when(s.startedAt))} · ${count} ${count === 1 ? "line" : "lines"} · ${esc(s.model)}</span>
            ${preview ? `<span class="h-prev">${esc(preview)}</span>` : ""}
          </button></li>`;
        })
        .join("")
    : `<li class="muted" style="padding:16px">${q ? "No sessions match." : "No saved sessions yet. Each recording is saved here."}</li>`;
  $("history-list").querySelectorAll("button[data-id]").forEach((b) => (b.onclick = () => openSessionSheet(b.dataset.id)));
}

async function openSessionSheet(id) {
  const session = await loadSession(id);
  if (!session) return toast("Couldn't open that session.");
  const sheet = $("session-sheet");
  const isLive = state.session?.id === id;
  sheet.innerHTML = `<div class="sheet-head"><h2>Session</h2><button class="icon-btn" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <label class="field"><span>Name</span><input id="ss-title" value="${esc(session.title)}" /></label>
    <p class="muted" style="font-size:13px;margin:0">${esc(when(session.startedAt))} · ${(session.segments ?? []).length} lines<br/>Transcribed with ${esc(session.model)}${session.translator ? `, translated with ${esc(session.translator)}` : ""}</p>
    <div class="row-actions">
      <button class="btn primary" id="ss-open">${isLive ? "Show" : "Open"}</button>
      <button class="btn" id="ss-copy">Copy</button>
      <button class="btn" id="ss-txt">Export .txt</button>
      <button class="btn" id="ss-json">Export .json</button>
      <button class="btn danger" id="ss-delete">Delete</button>
    </div>`;
  sheet.querySelector("[data-close]").onclick = closeSheets;
  $("ss-title").onchange = async (e) => {
    session.title = e.target.value.trim() || session.title;
    if (isLive) state.session.title = session.title;
    if (state.viewing?.id === id) state.viewing.title = session.title;
    await saveSession(isLive ? { ...session, segments: session.segments } : session);
    await refreshHistory();
    toast("Renamed");
  };
  $("ss-open").onclick = () => {
    closeSheets();
    if (isLive) closeViewing();
    else openViewing(session);
  };
  $("ss-copy").onclick = () => copyText(sessionText(session, { pinyinOf: state.settings.pinyin ? pinyinOf : null }));
  $("ss-txt").onclick = () => download(`${session.title}.txt`, sessionText(session, { pinyinOf: state.settings.pinyin ? pinyinOf : null }), "text/plain");
  $("ss-json").onclick = () => {
    const { dirty, synced, ...rest } = session;
    download(`${session.title}.json`, JSON.stringify(rest, null, 2), "application/json");
  };
  $("ss-delete").onclick = async () => {
    if (!confirm(`Delete "${session.title}"? This can't be undone.`)) return;
    await deleteSession(id);
    if (state.viewing?.id === id) closeViewing();
    if (isLive) startNewSession();
    closeSheets();
    await refreshHistory();
    toast("Deleted");
  };
  openSheet("session-sheet");
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    toast("Copied");
  }
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name.replace(/[\\/:*?"<>|]/g, "-") });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function initHistory() {
  $("open-history").onclick = async () => {
    await refreshHistory();
    openSheet("history");
  };
  $("close-history").onclick = closeSheets;
  $("history-search").oninput = renderList;
  $("copy-btn").onclick = () => {
    const s = currentForCopy();
    if (!s?.segments?.some((x) => x.zh || x.en)) return toast("Nothing to copy yet.");
    copyText(sessionText(s, { pinyinOf: state.settings.pinyin ? pinyinOf : null }));
  };
}
