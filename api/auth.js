// GET: who is signed in. POST {action: "signup" | "login" | "logout", username, password}.
import {
  clearCookie,
  createSession,
  currentUser,
  endSession,
  ensureSchema,
  hashPassword,
  json,
  sameOrigin,
  serverKeyFlags,
  sql,
  verifyPassword,
} from "./_lib.js";

export async function GET(request) {
  const user = await currentUser(request);
  return json({ user, signupNeedsCode: Boolean(process.env.SIGNUP_CODE), serverKeys: user ? serverKeyFlags() : {} });
}

export async function POST(request) {
  if (!sameOrigin(request)) return json({ error: "Cross-site request refused." }, 403);
  await ensureSchema();
  const body = await request.json().catch(() => ({}));
  const action = body.action;

  if (action === "logout") {
    await endSession(request);
    return json({ ok: true }, 200, { "set-cookie": clearCookie });
  }

  const username = String(body.username ?? "").trim();
  const password = String(body.password ?? "");
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username))
    return json({ error: "Username: 3 to 32 letters, numbers, dots, dashes, or underscores." }, 400);
  if (password.length < 8 || password.length > 200)
    return json({ error: "Password must be at least 8 characters." }, 400);

  if (action === "signup") {
    if (process.env.SIGNUP_CODE && body.code !== process.env.SIGNUP_CODE)
      return json({ error: "That invite code isn't right." }, 403);
    const taken = await sql`SELECT 1 FROM users WHERE lower(username) = lower(${username})`;
    if (taken.length) return json({ error: "That username is taken." }, 409);
    const rows = await sql`INSERT INTO users (username, pw_hash) VALUES (${username}, ${await hashPassword(password)}) RETURNING id`;
    const cookie = await createSession(Number(rows[0].id));
    return json({ user: { id: Number(rows[0].id), username }, serverKeys: serverKeyFlags() }, 201, { "set-cookie": cookie });
  }

  if (action === "login") {
    const rows = await sql`SELECT id, username, pw_hash FROM users WHERE lower(username) = lower(${username})`;
    const ok = rows[0] && (await verifyPassword(password, rows[0].pw_hash));
    if (!ok) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return json({ error: "Wrong username or password." }, 401);
    }
    const cookie = await createSession(Number(rows[0].id));
    return json({ user: { id: Number(rows[0].id), username: rows[0].username }, serverKeys: serverKeyFlags() }, 200, { "set-cookie": cookie });
  }

  return json({ error: "Unknown action." }, 400);
}
