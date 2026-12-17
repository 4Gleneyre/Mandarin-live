// Shared helpers for the API functions (files starting with _ are not deployed as routes).
import { neon } from "@neondatabase/serverless";
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb);
export const sql = neon(process.env.DATABASE_URL);

let schemaReady;
export function ensureSchema() {
  schemaReady ??= (async () => {
    await sql`CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      username TEXT NOT NULL,
      pw_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower ON users (lower(username))`;
    await sql`CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL
    )`;
    await sql`CREATE TABLE IF NOT EXISTS transcripts (
      id TEXT NOT NULL,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      translator TEXT NOT NULL DEFAULT '',
      started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      segments JSONB NOT NULL DEFAULT '[]'::jsonb,
      deleted BOOLEAN NOT NULL DEFAULT false,
      PRIMARY KEY (user_id, id)
    )`;
    await sql`CREATE TABLE IF NOT EXISTS rate_limits (
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      bucket TEXT NOT NULL,
      window_start TIMESTAMPTZ NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, bucket)
    )`;
  })().catch((error) => {
    schemaReady = undefined;
    throw error;
  });
  return schemaReady;
}

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const [kind, saltB64, keyB64] = String(stored).split("$");
  if (kind !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64");
  const key = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, { N: 16384, r: 8, p: 1 });
  return timingSafeEqual(key, expected);
}

const COOKIE = "ml_session";
const SESSION_DAYS = 60;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

export async function createSession(userId) {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await sql`INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (${sha256(token)}, ${userId}, ${expires.toISOString()})`;
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

function readToken(request) {
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return match ? match[1] : null;
}

/** The signed-in user ({id, username}) or null. */
export async function currentUser(request) {
  const token = readToken(request);
  if (!token) return null;
  await ensureSchema();
  const rows = await sql`SELECT u.id, u.username FROM auth_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${sha256(token)} AND s.expires_at > now()`;
  return rows[0] ? { id: Number(rows[0].id), username: rows[0].username } : null;
}

export async function endSession(request) {
  const token = readToken(request);
  if (token) await sql`DELETE FROM auth_sessions WHERE token_hash = ${sha256(token)}`;
}

/** Rejects cross-site writes: a state-changing request must come from this site. */
export function sameOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

/** Keys the app owner set in Vercel, which signed-in users may use through the server. */
export const SERVER_KEYS = {
  google: process.env.GEMINI_API_KEY || "",
  openrouter: process.env.OPENROUTER_API_KEY || "",
};
export const serverKeyFlags = () => ({ google: Boolean(SERVER_KEYS.google), openrouter: Boolean(SERVER_KEYS.openrouter) });

/** Per-user limits on the shared keys, per fixed window. */
export const LIMITS = {
  live: { max: 40, windowSec: 3600 }, // Gemini Live connections per hour
  stt: { max: 90, windowSec: 60 }, // transcription clips per minute
  translate: { max: 120, windowSec: 60 }, // translations per minute
  daily: { max: 3000, windowSec: 86400 }, // all shared-key calls per day
};

/** Counts one use; answers a 429 Response when over the limit, else null. */
export async function rateLimit(userId, bucket) {
  const checks = [bucket, "daily"];
  for (const name of checks) {
    const { max, windowSec } = LIMITS[name];
    const rows = await sql`INSERT INTO rate_limits (user_id, bucket, window_start, count)
      VALUES (${userId}, ${name}, now(), 1)
      ON CONFLICT (user_id, bucket) DO UPDATE SET
        count = CASE WHEN rate_limits.window_start < now() - make_interval(secs => ${windowSec}) THEN 1 ELSE rate_limits.count + 1 END,
        window_start = CASE WHEN rate_limits.window_start < now() - make_interval(secs => ${windowSec}) THEN now() ELSE rate_limits.window_start END
      RETURNING count`;
    if (rows[0].count > max)
      return json({ error: `Slow down: you've hit the ${name === "daily" ? "daily" : "per-" + (windowSec >= 3600 ? "hour" : "minute")} limit for the shared keys. Try again soon.` }, 429);
  }
  return null;
}
