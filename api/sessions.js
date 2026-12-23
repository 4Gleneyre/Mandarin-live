// Saved transcripts of the signed-in user.
// GET            list (no segments), with ?since=<iso> for ones changed since then (deleted ones included)
// GET ?id=       one, with its segments
// PUT {id,...}   create or update one (last write by updated_at wins)
// DELETE ?id=    mark one deleted
import { currentUser, json, sameOrigin, sql } from "./_lib.js";

const MAX_SEGMENTS = 5000;

const row = (r, withSegments) => ({
  id: r.id,
  title: r.title,
  model: r.model,
  translator: r.translator,
  startedAt: new Date(r.started_at).toISOString(),
  updatedAt: new Date(r.updated_at).toISOString(),
  deleted: r.deleted,
  ...(withSegments ? { segments: r.segments } : { preview: r.preview ?? "", count: Number(r.count ?? 0) }),
});

export async function GET(request) {
  const user = await currentUser(request);
  if (!user) return json({ error: "Sign in first." }, 401);
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (id) {
    const rows = await sql`SELECT * FROM transcripts WHERE user_id = ${user.id} AND id = ${id}`;
    return rows[0] ? json({ session: row(rows[0], true) }) : json({ error: "Not found." }, 404);
  }
  const since = url.searchParams.get("since");
  const rows = since
    ? await sql`SELECT id, title, model, translator, started_at, updated_at, deleted,
        jsonb_array_length(segments) AS count, left(coalesce(segments->0->>'en', ''), 120) AS preview
        FROM transcripts WHERE user_id = ${user.id} AND updated_at > ${since} ORDER BY started_at DESC LIMIT 1000`
    : await sql`SELECT id, title, model, translator, started_at, updated_at, deleted,
        jsonb_array_length(segments) AS count, left(coalesce(segments->0->>'en', ''), 120) AS preview
        FROM transcripts WHERE user_id = ${user.id} AND NOT deleted ORDER BY started_at DESC LIMIT 1000`;
  return json({ sessions: rows.map((r) => row(r, false)) });
}

export async function PUT(request) {
  if (!sameOrigin(request)) return json({ error: "Cross-site request refused." }, 403);
  const user = await currentUser(request);
  if (!user) return json({ error: "Sign in first." }, 401);
  const body = await request.json().catch(() => null);
  if (!body || typeof body.id !== "string" || !/^[\w-]{6,64}$/.test(body.id))
    return json({ error: "Bad session id." }, 400);
  const segments = Array.isArray(body.segments)
    ? body.segments.slice(0, MAX_SEGMENTS).map((s) => ({
        id: String(s.id ?? "").slice(0, 64),
        zh: String(s.zh ?? "").slice(0, 4000),
        en: String(s.en ?? "").slice(0, 8000),
        t: Number(s.t) || 0,
        ...(Number.isInteger(s.sp) && s.sp > 0 && s.sp < 1000 ? { sp: s.sp } : {}),
      }))
    : [];
  const title = String(body.title ?? "").slice(0, 200);
  const model = String(body.model ?? "").slice(0, 120);
  const translator = String(body.translator ?? "").slice(0, 120);
  const startedAt = new Date(body.startedAt ?? Date.now()).toISOString();
  const updatedAt = new Date(body.updatedAt ?? Date.now()).toISOString();
  const deleted = body.deleted === true;
  await sql`INSERT INTO transcripts (id, user_id, title, model, translator, started_at, updated_at, segments, deleted)
    VALUES (${body.id}, ${user.id}, ${title}, ${model}, ${translator}, ${startedAt}, ${updatedAt}, ${JSON.stringify(segments)}::jsonb, ${deleted})
    ON CONFLICT (user_id, id) DO UPDATE SET
      title = EXCLUDED.title, model = EXCLUDED.model, translator = EXCLUDED.translator,
      started_at = EXCLUDED.started_at, updated_at = EXCLUDED.updated_at,
      segments = EXCLUDED.segments, deleted = EXCLUDED.deleted
    WHERE transcripts.updated_at <= EXCLUDED.updated_at`;
  return json({ ok: true });
}

export async function DELETE(request) {
  if (!sameOrigin(request)) return json({ error: "Cross-site request refused." }, 403);
  const user = await currentUser(request);
  if (!user) return json({ error: "Sign in first." }, 401);
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return json({ error: "Missing id." }, 400);
  await sql`UPDATE transcripts SET deleted = true, segments = '[]'::jsonb, updated_at = now()
    WHERE user_id = ${user.id} AND id = ${id}`;
  return json({ ok: true });
}
