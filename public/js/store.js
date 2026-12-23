// Saved sessions: IndexedDB on the device, synced to the signed-in account on the server.
// A session: {id, title, model, translator, startedAt, updatedAt, segments: [{id, zh, en, t, m, sp}], deleted, dirty}
// sp is the speaker's number (1, 2, …), on models that tell speakers apart.

let dbPromise = null;
let dbName = null;

export function openStore(userId) {
  const name = `mandarin-live-${userId}`;
  if (dbPromise && dbName === name) return dbPromise;
  dbName = name;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("sessions", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(mode, fn) {
  const db = await dbPromise;
  return new Promise((resolve, reject) => {
    const t = db.transaction("sessions", mode);
    const store = t.objectStore("sessions");
    const result = fn(store);
    t.oncomplete = () => resolve(result?.result ?? result);
    t.onerror = () => reject(t.error);
  });
}

export const getLocal = (id) => tx("readonly", (s) => s.get(id));
export const putLocal = (session) => tx("readwrite", (s) => s.put(session));
export const allLocal = async () => {
  const rows = (await tx("readonly", (s) => s.getAll())) ?? [];
  return rows.filter((r) => !r.deleted).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
};

/** Saves on the device now and on the server when it can. */
export async function saveSession(session) {
  session.updatedAt = new Date().toISOString();
  session.dirty = true;
  await putLocal(session);
  pushOne(session).catch(() => {});
}

async function pushOne(session) {
  const response = await fetch("/api/sessions", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(session),
  });
  if (!response.ok) throw new Error(`Couldn't sync (${response.status}).`);
  const latest = await getLocal(session.id);
  if (latest && latest.updatedAt === session.updatedAt) {
    latest.dirty = false;
    latest.synced = true;
    await putLocal(latest);
  }
}

export async function deleteSession(id) {
  const session = (await getLocal(id)) ?? { id, startedAt: new Date().toISOString() };
  session.deleted = true;
  session.segments = [];
  session.updatedAt = new Date().toISOString();
  session.dirty = true;
  await putLocal(session);
  pushOne(session).catch(() => {});
}

/** Pushes what changed here, then pulls the list from the server. Returns true if anything changed. */
export async function sync() {
  const local = (await tx("readonly", (s) => s.getAll())) ?? [];
  await Promise.allSettled(local.filter((s) => s.dirty).map(pushOne));
  const response = await fetch("/api/sessions");
  if (!response.ok) return false;
  const { sessions } = await response.json();
  const byId = new Map(local.map((s) => [s.id, s]));
  let changed = false;
  const remoteIds = new Set(sessions.map((s) => s.id));
  for (const mine of local) {
    // Deleted on another device: it synced before, isn't changed here, and the server no longer lists it.
    if (!mine.dirty && !mine.deleted && mine.synced && !remoteIds.has(mine.id)) {
      await putLocal({ ...mine, deleted: true, segments: [] });
      changed = true;
    }
  }
  for (const remote of sessions) {
    const mine = byId.get(remote.id);
    if (!mine || (!mine.dirty && mine.updatedAt < remote.updatedAt)) {
      // Keep the list entry now; its segments load when it's opened.
      await putLocal({ ...remote, segments: null, dirty: false, synced: true });
      changed = true;
    }
  }
  return changed;
}

/** The session with its segments, fetched from the server if this device only has its summary. */
export async function loadSession(id) {
  const local = await getLocal(id);
  if (local?.segments) return local;
  const response = await fetch(`/api/sessions?id=${encodeURIComponent(id)}`);
  if (!response.ok) return local;
  const { session } = await response.json();
  const full = { ...session, dirty: false, synced: true };
  await putLocal(full);
  return full;
}

export function sessionText(session, { pinyinOf } = {}) {
  const lines = [`${session.title}`, ""];
  let speaker = null;
  for (const seg of session.segments ?? []) {
    if (!seg.zh && !seg.en) continue;
    if (seg.sp && seg.sp !== speaker) lines.push(`Speaker ${seg.sp}:`);
    speaker = seg.sp ?? null;
    if (seg.zh) lines.push(seg.zh);
    if (pinyinOf && seg.zh) lines.push(pinyinOf(seg.zh));
    if (seg.en) lines.push(seg.en);
    lines.push("");
  }
  return lines.join("\n").trim() + "\n";
}
