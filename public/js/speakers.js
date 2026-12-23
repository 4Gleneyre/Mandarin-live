// Turns Scribe's per-character speaker labels into lines, one per speaker turn.

/** Which of the six speaker colors (1-6) a speaker number gets. */
export const speakerColor = (n) => ((n - 1) % 6) + 1;

const PUNCT = /^[\s\p{P}\p{S}]*$/u;
const LEADING = /^[\s.…—\-，。、,？！?!；;]+/u;
// Shorter than this, a change of speaker inside a phrase is taken as a mislabel rather than a real one.
const MIN_RUN = 3;

const size = (text) => [...text.replace(/[\s\p{P}\p{S}]/gu, "")].length;

/**
 * Cleans up labels that aren't settled: the words of one phrase go to whoever said most of it, unless
 * someone else clearly said a stretch of it. `words` are {text, speaker_id, start, end}; `known(word)`
 * answers the last speaker heard at that moment, for words not labeled yet.
 * Answers [{speaker, text}], a new entry where the speaker changes; speaker is null until known.
 */
export function speakerTurns(words, known = () => null) {
  // Phrases end at punctuation.
  const phrases = [];
  let phrase = [];
  const endPhrase = () => {
    if (phrase.length) phrases.push(phrase);
    phrase = [];
  };
  let ended = false;
  for (const word of words ?? []) {
    if (!word?.text) continue;
    const punct = PUNCT.test(word.text);
    if (ended && !punct) endPhrase();
    phrase.push({ text: word.text, punct, speaker: word.speaker_id ?? known(word) ?? null });
    if (/\S/.test(word.text)) ended = /\p{P}\s*$/u.test(word.text);
  }
  endPhrase();

  const turns = [];
  const add = (speaker, text) => {
    const last = turns.at(-1);
    // Words without a speaker yet stay with whoever is talking.
    if (last && (last.speaker === speaker || speaker === null)) last.text += text;
    else if (last && last.speaker === null) Object.assign(last, { speaker, text: last.text + text });
    else turns.push({ speaker, text });
  };
  for (const items of phrases) {
    const votes = new Map();
    const runs = [];
    for (const item of items) {
      const run = runs.at(-1);
      if (item.punct || item.speaker === null || run?.speaker === item.speaker) {
        if (run) run.text += item.text;
        else runs.push({ speaker: item.speaker !== null && !item.punct ? item.speaker : undefined, text: item.text });
      } else if (run && run.speaker === undefined) Object.assign(run, { speaker: item.speaker, text: run.text + item.text });
      else runs.push({ speaker: item.speaker, text: item.text });
      if (!item.punct && item.speaker !== null) votes.set(item.speaker, (votes.get(item.speaker) ?? 0) + size(item.text));
    }
    const main = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    for (const run of runs) add(run.speaker !== undefined && size(run.text) >= MIN_RUN ? run.speaker : main, run.text);
  }
  return turns.map((t, i) => ({ speaker: t.speaker, text: (i ? t.text.replace(LEADING, "") : t.text).trim() })).filter((t) => t.text);
}

/** Splits text that has no labels yet where the turns before it changed speaker; anything new goes to the last. */
export function splitLike(turns, text) {
  const out = [];
  const chars = [...text];
  let at = 0;
  turns.slice(0, -1).forEach((turn) => {
    let left = size(turn.text);
    const from = at;
    while (at < chars.length && (left > 0 || PUNCT.test(chars[at]))) if (!PUNCT.test(chars[at++])) left--;
    out.push({ speaker: turn.speaker, text: chars.slice(from, at).join("").trim() });
  });
  out.push({ speaker: turns.at(-1).speaker, text: chars.slice(at).join("").trim() });
  return out.filter((t) => t.text);
}
