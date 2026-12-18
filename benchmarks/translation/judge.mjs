import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(process.env.ENV_FILE || ".env", "utf8").trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const items = Object.fromEntries(JSON.parse(fs.readFileSync("items.json", "utf8")).map((i) => [i.id, i]));
const raw = JSON.parse(fs.readFileSync(fs.readdirSync(".").filter((f) => f.startsWith("raw-")).sort().pop(), "utf8"));
const models = [...new Set(raw.map((r) => r.model))];
const scores = [];
await Promise.all(Object.keys(items).map(async (id) => {
  const it = items[id];
  const rows = raw.filter((r) => r.id === id);
  const listFull = rows.map((r, k) => `F${k}: ${r.full.out ?? "(error)"}`).join("\n");
  const prefix = rows[0].prefix;
  const listPart = rows.map((r, k) => `P${k}: ${r.part.out ?? "(error)"}`).join("\n");
  const prompt = `Mandarin source: ${it.zh}\nReference English: ${it.en}\n\nFull-sentence translations:\n${listFull}\n\nThe source was also cut mid-sentence to this fragment (as a live caption would see it): ${prefix}\nFragment translations:\n${listPart}\n\nScore each full translation F0..F${rows.length - 1} from 1 to 10 for accuracy and natural English (10 = as good as the reference). Score each fragment translation P0..P${rows.length - 1} from 1 to 10 for faithfully translating only the fragment (deduct heavily for inventing words not in the fragment, for refusing, or for adding notes). Answer JSON only: {"F":[...],"P":[...]}`;
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${env.OPENROUTER_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({ model: "openai/gpt-6.2-sol", temperature: 0, response_format: { type: "json_object" }, messages: [{ role: "user", content: prompt }] }) });
  const j = await r.json();
  try {
    const s = JSON.parse(j.choices[0].message.content.replace(/^```json|```$/g, ""));
    rows.forEach((row, k) => scores.push({ model: row.model, id, F: s.F[k], P: s.P[k] }));
  } catch (e) { console.error("judge fail", id, JSON.stringify(j).slice(0, 200)); }
}));
fs.writeFileSync("scores.json", JSON.stringify(scores, null, 1));
const med = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : NaN; };
const p90 = (a) => { const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length * 0.9)] ?? NaN; };
const table = models.map((m) => {
  const rs = raw.filter((r) => r.model === m);
  const ok = rs.filter((r) => r.full.out && !r.full.error);
  const all = rs.flatMap((r) => [r.full, r.part]).filter((x) => x.ttft > 0);
  const sc = scores.filter((s) => s.model === m);
  const avg = (k) => (sc.reduce((a, s) => a + (Number(s[k]) || 0), 0) / (sc.length || 1)).toFixed(2);
  const cost = rs.reduce((a, r) => a + (r.full.cost || 0) + (r.part.cost || 0), 0);
  return { model: m, ok: `${ok.length}/${rs.length}`, errors: rs.filter((r) => r.full.error || r.part.error).map((r) => (r.full.error || r.part.error)).slice(0, 1).join(""), ttft_med: med(all.map((x) => x.ttft)), ttft_p90: p90(all.map((x) => x.ttft)), total_med: med(all.map((x) => x.total)), full_score: avg("F"), fragment_score: avg("P"), cost_per_1000: (cost / (rs.length * 2) * 1000).toFixed(3) };
}).sort((a, b) => a.ttft_med - b.ttft_med);
console.table(table);
fs.writeFileSync("table.json", JSON.stringify(table, null, 1));
