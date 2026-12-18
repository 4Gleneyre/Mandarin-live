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
  allmodels: process.env.ALLMODELS_API_KEY || "",
};
export const SHARED_AZURE_SPEECH = {
  key: process.env.AZURE_SPEECH_KEY?.trim() || "",
  resource: process.env.AZURE_SPEECH_RESOURCE?.trim() || "",
};

export const serverKeyFlags = () => ({
  azureStream: Boolean(process.env.AZURE_STREAMING_ENABLED === "true" && process.env.RELAY_URL && process.env.RELAY_SECRET),
  azure: Boolean(SHARED_AZURE_SPEECH.key && /^[a-z0-9-]{2,64}$/i.test(SHARED_AZURE_SPEECH.resource)),
  google: Boolean(SERVER_KEYS.google),
  openrouter: Boolean(SERVER_KEYS.openrouter),
  allmodels: Boolean(SERVER_KEYS.allmodels),
});
