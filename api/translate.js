// POST {engine: "openrouter" | "google", model, prompt, system}: one translation with the app's shared key.
import { currentUser, json, rateLimit, sameOrigin, SERVER_KEYS } from "./_lib.js";

const MODEL_RE = /^[\w./:-]{2,100}$/;

export async function POST(request) {
  if (!sameOrigin(request)) return json({ error: "Cross-site request refused." }, 403);
  const user = await currentUser(request);
  if (!user) return json({ error: "Sign in first." }, 401);
  const body = await request.json().catch(() => ({}));
  const engine = body.engine === "google" ? "google" : "openrouter";
  const key = SERVER_KEYS[engine];
  if (!key) return json({ error: `No shared ${engine === "google" ? "Google" : "OpenRouter"} key is set up. Add your own in settings.` }, 503);
  const model = String(body.model ?? "");
  if (!MODEL_RE.test(model)) return json({ error: "Bad model name." }, 400);
  const prompt = String(body.prompt ?? "").slice(0, 6000);
  const system = String(body.system ?? "").slice(0, 2000);
  if (!prompt) return json({ text: "" });
  const limited = await rateLimit(user.id, "translate");
  if (limited) return limited;

  if (engine === "openrouter") {
    const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "X-Title": "Mandarin Live" },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 1500,
        reasoning: { effort: "minimal" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
      }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: `OpenRouter (${r.status}): ${data.error?.message || "request failed"}` }, r.status);
    return json({ text: String(data.choices?.[0]?.message?.content ?? "").trim() });
  }

  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 1500, thinkingConfig: { thinkingLevel: "minimal" } },
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return json({ error: `Gemini (${r.status}): ${data.error?.message || "request failed"}` }, r.status);
  const text = (data.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
  return json({ text: text.trim() });
}
