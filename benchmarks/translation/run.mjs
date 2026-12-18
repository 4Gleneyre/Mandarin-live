// Translation benchmark for live use: streamed time-to-first-token, total time, cost, and output,
// for full sentences and for a 60% prefix (what a live draft sees mid-sentence).
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE || ".env", "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const items = JSON.parse(fs.readFileSync("items.json", "utf8"));
const MODELS = process.argv.slice(2);
const SYSTEM = "You translate live Mandarin Chinese speech transcripts into natural, faithful English. The text may be an unfinished fragment: translate only what is there, never guess the rest. Reply with the English translation only.";

async function call(model, text, useReasoning = true) {
  const t0 = performance.now();
  const body = { model, stream: true, temperature: 0.2, max_tokens: Number(process.env.MAXTOK || 300), messages: [{ role: "system", content: SYSTEM }, { role: "user", content: text }], usage: { include: true } };
  if (useReasoning) body.reasoning = { effort: "minimal", exclude: true };
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${env.OPENROUTER_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) {
    const err = await r.text();
    if (useReasoning && /reasoning/i.test(err)) return call(model, text, false);
    return { error: `${r.status} ${err.slice(0, 160)}` };
  }
  let ttft = null, out = "", cost = 0, buf = "";
  const dec = new TextDecoder();
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim(); if (data === "[DONE]") continue;
      try {
        const j = JSON.parse(data);
        const d = j.choices?.[0]?.delta?.content;
        if (d) { if (ttft === null) ttft = performance.now() - t0; out += d; }
        if (j.usage?.cost) cost = j.usage.cost;
      } catch {}
    }
  }
  return { ttft: Math.round(ttft ?? -1), total: Math.round(performance.now() - t0), out: out.trim(), cost };
}

const results = [];
await Promise.all(MODELS.map(async (model) => {
  for (let k = 0; k < items.length; k += 2) {
    await Promise.all(items.slice(k, k + 2).map(async (it) => {
      const chars = [...it.zh];
      const prefix = chars.slice(0, Math.max(4, Math.round(chars.length * 0.6))).join("");
      const full = await call(model, it.zh);
      const part = await call(model, prefix);
      results.push({ model, id: it.id, full, prefix, part });
    }));
  }
  console.error("done", model);
}));
fs.writeFileSync(`raw-${Date.now()}.json`, JSON.stringify(results, null, 1));
