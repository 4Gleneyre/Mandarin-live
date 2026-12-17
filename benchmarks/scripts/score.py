import json, re, csv, statistics, unicodedata
import opencc, cn2an, jiwer
t2s = opencc.OpenCC('t2s')
refs = {l.split('\t')[0]: l.split('\t')[1] for l in open('/tmp/feaa/bench/clips/refs.tsv', encoding='utf-8').read().strip().split('\n')}
def norm(s):
    s = t2s.convert(s or '')
    try: s = cn2an.transform(s, 'an2cn')   # Arabic digits -> Chinese numerals, both sides
    except Exception: pass
    s = unicodedata.normalize('NFKC', s).lower()
    return ''.join(ch for ch in s if not unicodedata.category(ch).startswith(('P', 'Z', 'S', 'C')))
def edits(r, h):
    m = jiwer.process_characters(r, h) if r else None
    return (m.substitutions + m.deletions + m.insertions) if m else len(h)
LABEL = {
 ('am-batch','elevenlabs/scribe-v3'):'ElevenLabs Scribe v3', ('am-batch','openai/gpt-transcribe'):'OpenAI GPT Transcribe',
 ('am-batch','xai/grok-stt'):'Grok STT (batch)', ('am-batch','qwen/qwen3-asr-flash'):'Qwen3 ASR Flash',
 ('am-batch','soniox/stt-async-v6'):'Soniox v6 (async)', ('am-batch','gemini/gemini-3-5-transcribe'):'Gemini 3.5 Transcribe',
 ('am-stream','elevenlabs/scribe-v3-live'):'Scribe v3 Live (stream)', ('am-stream','xai/grok-stt'):'Grok STT (stream)',
 ('am-stream','qwen/qwen3-asr-flash-realtime'):'Qwen3 ASR Flash Realtime (stream)', ('am-stream','soniox/stt-rt-v6'):'Soniox stt-rt-v6 (stream)',
 ('am-stream','openai/gpt-live-transcribe'):'GPT Live Transcribe (stream)', ('gemini','gemini-live-1'):'Gemini Live 1 (stream)',
 ('gemini','gemini-transcribe-live-1'):'Gemini Transcribe Live 1 (stream)', ('openrouter','google/gemini-3.8-flash'):'OpenRouter Gemini 3.8 Flash',
}
rows = [json.loads(l) for l in open('/tmp/feaa/bench/results.jsonl', encoding='utf-8')]
by = {}
with open('/tmp/feaa/bench/results.csv', 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f); w.writerow(['model', 'clip', 'cer', 'errors', 'ref_chars', 'latency_ms', 'reference', 'hypothesis', 'error'])
    for r in rows:
        name = LABEL.get((r['kind'], r['model']), r['model'])
        ref = norm(refs[r['clip']])
        if 'error' in r:
            w.writerow([name, r['clip'], '', '', len(ref), r['ms'], refs[r['clip']], '', r['error'][:200]]); continue
        hyp = norm(r['text']); e = edits(ref, hyp)
        w.writerow([name, r['clip'], round(e / len(ref), 4), e, len(ref), r['ms'], refs[r['clip']], r['text'], ''])
        by.setdefault(name, []).append((r['clip'], e, len(ref), r['ms']))
# Same-clip comparison: CER on the 10-clip subset for everyone, so streaming and batch compare fairly.
sub = {f'c{i:02d}' for i in range(1, 11)}
table = []
for name, xs in by.items():
    E = sum(x[1] for x in xs); C = sum(x[2] for x in xs)
    xs10 = [x for x in xs if x[0] in sub]
    E10 = sum(x[1] for x in xs10); C10 = sum(x[2] for x in xs10)
    table.append((name, len(xs), E / C, statistics.mean(x[1] / x[2] for x in xs), (E10 / C10) if C10 else None, len(xs10), statistics.median(x[3] for x in xs)))
table.sort(key=lambda t: t[2])
print(f"{'model':38} {'clips':>5} {'CER(all)':>8} {'meanCER':>8} {'CER c01-10':>10} {'medLat':>7}")
for t in table:
    print(f"{t[0]:38} {t[1]:>5} {t[2]*100:7.2f}% {t[3]*100:7.2f}% {('%.2f%%'%(t[4]*100)) if t[4] is not None else '-':>10} {t[6]/1000:6.1f}s")
json.dump(table, open('/tmp/feaa/bench/table.json', 'w'))
