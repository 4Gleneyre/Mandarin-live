// POST: a one-use, short-lived Gemini Live token made with the app's shared Google key,
// so the key itself never reaches the browser. Signed-in users only, rate limited.
import { currentUser, json, rateLimit, sameOrigin, SERVER_KEYS } from "./_lib.js";

const MODELS = new Set(["gemini-live-1", "gemini-transcribe-live-1"]);

export async function POST(request) {
  if (!sameOrigin(request)) return json({ error: "Cross-site request refused." }, 403);
  const user = await currentUser(request);
  if (!user) return json({ error: "Sign in first." }, 401);
  if (!SERVER_KEYS.google) return json({ error: "No shared Google key is set up. Add your own in settings." }, 503);
  const body = await request.json().catch(() => ({}));
  if (!MODELS.has(body.model)) return json({ error: "Unknown Live model." }, 400);
  const limited = await rateLimit(user.id, "live");
  if (limited) return limited;
  const now = Date.now();
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/auth_tokens", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": SERVER_KEYS.google },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + 30 * 60e3).toISOString(),
      newSessionExpireTime: new Date(now + 60e3).toISOString(),
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.name)
    return json({ error: `Google: ${data.error?.message || "couldn't start a Live session"}` }, response.status === 429 ? 429 : 502);
  return json({ token: data.name });
}
