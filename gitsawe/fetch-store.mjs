#!/usr/bin/env node
/**
 * Vendor the printed መጽሐፈ ግጻዌ (Aksum Press) from EOTCOpenSource/store into
 * gitsawe/store/, pinned to one commit, keeping only what the pipeline reads:
 * citations, the Ge'ez incipit of each reading (used to check citations
 * against the Bible text), titles and anaphora names.
 *
 *   node gitsawe/fetch-store.mjs            # re-vendor the pinned commit
 *   node gitsawe/fetch-store.mjs <sha>      # move the pin to <sha>
 *
 * Licence: the transcription is MIT (see the upstream README). The liturgical
 * text itself is the heritage of the EOTC.
 *
 * After vendoring, run `node gitsawe/parse.mjs` — store.mjs merges this into
 * gitsawe.json and distributes it.
 */
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'store');
const PIN = join(OUT, 'SOURCE-COMMIT.txt');

const sha = process.argv[2]
  ?? (existsSync(PIN) ? readFileSync(PIN, 'utf8').trim().split(/\s+/)[0] : null);
if (!sha) {
  console.error('usage: node gitsawe/fetch-store.mjs <commit-sha>');
  process.exit(1);
}

const BASE = `https://raw.githubusercontent.com/EOTCOpenSource/store/${sha}/lectionary/gitsawe`;
async function get(path) {
  const r = await fetch(`${BASE}/${path}`);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

const SLOTS = ['msbak', 'gospel', 'pauline', 'catholic', 'acts'];

/** One reading → {book, chapter, start?, end?, citation, incipit?}. */
function reading(r) {
  if (!r?.verse) return null;
  const out = {
    book: r.verse.bookTitle,
    chapter: r.verse.chapter,
    citation: r.verse.citation ?? r.citation,
  };
  if (r.verse.start != null) out.start = r.verse.start;
  if (r.verse.end != null) out.end = r.verse.end;
  const g = r.text?.geez;
  if (g) out.incipit = g.split('\n')[0].trim();
  return out;
}

function service(s) {
  if (!s || typeof s !== 'object') return undefined;
  const out = {};
  for (const k of SLOTS) {
    const arr = (s[k] ?? []).map(reading).filter(Boolean);
    if (arr.length) out[k] = arr;
  }
  const ana = Array.isArray(s.anaphora) ? s.anaphora[0] : undefined;
  if (ana) out.anaphora = ana;
  return Object.keys(out).length ? out : undefined;
}

const daily = (await get('daily-gitsawe.json')).map((d) => ({
  date: d.date,
  title: d.title,
  negh: service(d.negh),
  kidassie: service(d.kidassie),
  serk: service(d.serk),
}));

const movable = (await get('parts/02-movable-feasts.json')).sections.map((s) => ({
  title: s.title,
  negh: service(s.negh),
  kidassie: service(s.kidassie),
  serk: service(s.serk),
}));

const sundays = (await get('parts/03-sunday-hymns.json')).sections.map((s) => ({
  period: s.period ?? null,
  hymn: s.hymn ?? null,
  readings: service(s.readings),
}));

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'daily.json'), JSON.stringify(daily));
writeFileSync(join(OUT, 'movable.json'), JSON.stringify(movable));
writeFileSync(join(OUT, 'sundays.json'), JSON.stringify(sundays));
writeFileSync(PIN, `${sha}\nhttps://github.com/EOTCOpenSource/store/tree/${sha}/lectionary/gitsawe\n`);
console.log(`vendored ${daily.length} days, ${movable.length} movable, ${sundays.length} Sunday sections @ ${sha}`);
