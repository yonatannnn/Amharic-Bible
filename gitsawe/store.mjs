/**
 * Merge the printed መጽሐፈ ግጻዌ (gitsawe/store/, vendored by fetch-store.mjs)
 * into the day table parse.mjs builds from the monthly PDFs.
 *
 * WHY: the PDFs are a one-line-per-day summary drawn for 2016 EC. The book is
 * the authority churches read from: it also carries each day's title, the
 * ዘነግህ and ዘሠርክ Gospels, and — the part the PDFs cannot express at all —
 * readings that move with ፋሲካ (ነነዌ, every weekday of ዐቢይ ጾም, ርክበ ካህናት,
 * ዕርገት, ጰራቅሊጦስ) and the seasonal Sundays.
 *
 * TRUST: ~0.9% of the book's citations are impossible as printed (see upstream
 * KNOWN_ISSUES.md) and a few omit the 1/2 of an epistle. Every citation is
 * therefore checked against the Bible text before it is used:
 *   1. the chapter and verses must exist in am-2000;
 *   2. an epistle printed without its number is decided by the reading's Ge'ez
 *      incipit, matched against gez-1980;
 *   3. a citation that still fails falls back to the PDF's reading for the same
 *      day and slot, and is otherwise dropped — never guessed.
 */
import { readFileSync, readdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const STORE = join(HERE, 'store');

/* ── book titles (as the book prints them) → our ids ─────────────────── */

const TITLE = {
  'መዝሙረ ዳዊት': ['PSA'],
  'የማቴዎስ ወንጌል': ['MAT'], 'የማርቆስ ወንጌል': ['MRK'],
  'የሉቃስ ወንጌል': ['LUK'], 'የዮሐንስ ወንጌል': ['JHN'],
  'ግብረ ሐዋርያት': ['ACT'],
  'ወደ ሮሜ ሰዎች': ['ROM'],
  'ወደ ቆሮንቶስ ሰዎች 1': ['1CO'], 'ወደ ቆሮንቶስ ሰዎች 2': ['2CO'],
  'ወደ ቆሮንቶስ ሰዎች': ['1CO', '2CO'],
  'ወደ ገላትያ ሰዎች': ['GAL'], 'ወደ ኤፌሶን ሰዎች': ['EPH'],
  'ወደ ፊልጵስዩስ ሰዎች': ['PHP'], 'ወደ ቆላስይስ ሰዎች': ['COL'],
  'ወደ ተሰሎንቄ ሰዎች 1': ['1TH'], 'ወደ ተሰሎንቄ ሰዎች 2': ['2TH'],
  'ወደ ተሰሎንቄ ሰዎች': ['1TH', '2TH'],
  'ወደ ጢሞቴዎስ 1': ['1TI'], 'ወደ ጢሞቴዎስ 2': ['2TI'],
  'ወደ ቲቶ': ['TIT'], 'ወደ ፊልሞና': ['PHM'], 'ወደ ዕብራውያን': ['HEB'],
  'የያዕቆብ መልእክት': ['JAS'],
  'የጴጥሮስ መልእክት 1': ['1PE'], 'የጴጥሮስ መልእክት 2': ['2PE'],
  'የጴጥሮስ መልእክት': ['1PE', '2PE'],
  'የዮሐንስ መልእክት 1': ['1JN'], 'የዮሐንስ መልእክት 2': ['2JN'],
  'የዮሐንስ መልእክት 3': ['3JN'], 'የዮሐንስ መልእክት': ['1JN', '2JN', '3JN'],
  'የይሁዳ መልእክት': ['JUD'], 'የዮሐንስ ራእይ': ['REV'],
};

/* ── the Bible text, for checking ────────────────────────────────────── */

const CANON = JSON.parse(readFileSync(
  join(ROOT, 'web', 'supabase', 'functions', '_shared', 'canon-data.json'), 'utf8'));
const NUM = new Map(CANON.map((b) => [b.id, b.num]));

const amCache = new Map();
/** Verse count of a chapter in am-2000 (the text the apps and bots show). */
function verseCount(id, ch) {
  const num = NUM.get(id);
  if (!num) return 0;
  if (!amCache.has(num)) {
    const f = join(ROOT, 'web', 'public', 'bible', `${String(num).padStart(2, '0')}.json`);
    amCache.set(num, existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null);
  }
  const b = amCache.get(num);
  if (!b) throw new Error(`web/public/bible is missing book ${num} — restore the Bible text first (see README)`);
  return b.chapters?.[ch - 1]?.verses?.length ?? 0;
}

const GEZ_DIR = join(ROOT, 'bible81', 'data', 'gez-1980', 'books');
const gez = new Map();
if (existsSync(GEZ_DIR)) {
  for (const f of readdirSync(GEZ_DIR)) {
    const b = JSON.parse(readFileSync(join(GEZ_DIR, f), 'utf8'));
    gez.set(b.book, b.chapters);
  }
}

/** Ge'ez letters only — punctuation, spaces and digits removed. */
const norm = (s) => (s ?? '').replace(/[^ሀ-ፚ]/g, '');

/**
 * Does the Ge'ez verse at (id, ch, v) open the way the book's incipit does?
 * Editions differ in small ways, so compare the first few letters, allowing
 * the conjunction ወ to be present on one side only.
 */
function incipitMatches(id, ch, v, incipit) {
  const verse = gez.get(id)?.find((c) => c.n === ch)?.verses?.find((x) => x.n === v);
  if (!verse || !incipit) return false;
  const a = norm(incipit).replace(/^ወ/, '').slice(0, 4);
  const b = norm(verse.t).replace(/^ወ/, '');
  return a.length >= 3 && b.slice(0, 12).includes(a);
}

/**
 * Word-level likeness of the incipit to a verse's opening: how many of the
 * incipit's first three words appear among the verse's first five. Used only
 * to RELOCATE a misprinted citation within its own chapter, where the letter
 * test above is too strict for edition differences ("ወእምዝ መጽኡ ሰብእ" vs
 * "ወእምዝ አውሥእዎ ሰብእ", Mt 12:38).
 */
function incipitScore(id, ch, v, incipit) {
  const verse = gez.get(id)?.find((c) => c.n === ch)?.verses?.find((x) => x.n === v);
  if (!verse || !incipit) return 0;
  const words = (t) => t.split(/[\s።፡፣፤፥፦]+/).map(norm).filter(Boolean);
  const want = words(incipit).slice(0, 3);
  const have = new Set(words(verse.t).slice(0, 5));
  return want.filter((w) => have.has(w)).length;
}

/** The one verse in the chapter the incipit opens, or null if not unique. */
function locate(id, ch, n, incipit) {
  const strict = [];
  for (let v = 1; v <= n; v++) if (incipitMatches(id, ch, v, incipit)) strict.push(v);
  if (strict.length === 1) return strict[0];
  let best = 0, at = [];
  for (let v = 1; v <= n; v++) {
    const sc = incipitScore(id, ch, v, incipit);
    if (sc > best) { best = sc; at = [v]; } else if (sc === best) at.push(v);
  }
  return best >= 2 && at.length === 1 ? at[0] : null;
}

/* ── citations ───────────────────────────────────────────────────────── */

const G_ONES = '፩፪፫፬፭፮፯፰፱';
const G_TENS = '፲፳፴፵፶፷፸፹፺';
function geezNum(s) {
  let n = 0, cur = 0;
  for (const c of s) {
    const o = G_ONES.indexOf(c), t = G_TENS.indexOf(c);
    if (o >= 0) cur += o + 1;
    else if (t >= 0) cur += (t + 1) * 10;
    else if (c === '፻') { n += (cur || 1) * 100; cur = 0; }
  }
  return n + cur;
}

/**
 * A reading may run across a chapter break ("ም· ፰ ቍ· ፴፬ – ም ፱ ቍ· ፩ – ፪").
 * The upstream `verse` object only describes the first chapter, so the
 * citation string is read for the second one.
 */
function spans(r) {
  const cit = r.citation ?? '';
  const toEnd = /ፍ\s*፡?\s*ም/.test(cit);
  const chapters = [...cit.matchAll(/ም\s*·?\s*([፩-፼]+)\s*ቍ\s*·?\s*([፩-፼]+)/g)]
    .map((m) => ({ ch: geezNum(m[1]), v: geezNum(m[2]) }));
  if (chapters.length >= 2 && chapters[1].ch === r.chapter + 1) {
    const tail = cit.slice(cit.lastIndexOf('ቍ'));
    const nums = [...tail.matchAll(/[፩-፼]+/g)].map((m) => geezNum(m[0]));
    return [
      { chapter: r.chapter, start: r.start ?? chapters[0].v, toEnd: true },
      { chapter: chapters[1].ch, start: 1, end: nums[nums.length - 1] ?? chapters[1].v },
    ];
  }
  if (r.start == null) return [{ chapter: r.chapter }];
  if (r.end != null) return [{ chapter: r.chapter, start: r.start, end: r.end }];
  return [{ chapter: r.chapter, start: r.start, ...(toEnd ? { toEnd: true } : { end: r.start }) }];
}

// am-2000 numbers some chapters short of the Ge'ez the book was set from
// (merged verse boundaries: its Matthew 28 has 19 verses; the Psalter splits
// differently). A range that overruns the chapter by this much is read to the
// chapter's end — the text is there, under the previous number.
const OVERRUN = 3;

/** The citation, made to fit am-2000, or null if it cannot be made to fit. */
function fit(id, s, incipit) {
  const n = verseCount(id, s.chapter);
  if (!n) return null;
  if (s.start == null) return s;
  let { start, end } = s;
  // An impossible citation (start past the chapter, or a range running off
  // it) is a misprint or a misread numeral: relocate it by its incipit when
  // exactly one verse fits, keeping the printed length.
  if (start < 1 || start > n || (end != null && end > n)) {
    const at = locate(id, s.chapter, n, incipit);
    if (at != null && at !== start) {
      if (end != null) end = Math.min(n, at + Math.max(0, end - start));
      start = at;
      stats.repaired++;
    } else if (start < 1 || start > n) {
      return null;
    }
  }
  if (s.toEnd) return { ...s, start };
  if (end < start) return null;
  if (end > n) {
    if (end - n > OVERRUN) return null;
    return { chapter: s.chapter, start, toEnd: true };
  }
  return { ...s, start, end };
}

export const stats = { ok: 0, disambiguated: 0, repaired: 0, incipitChosePdf: [], fellBack: 0, dropped: [], gospelChanged: [] };

/**
 * Store reading → our Ref objects (one per chapter), or null when it cannot be
 * verified. Shape matches what parse.mjs emits: {ref, book, chapter, start?,
 * end?, toEnd?, raw}.
 */
function toRefs(r) {
  const ids = TITLE[r.book];
  if (!ids) return null;
  const raw = spans(r);
  const fitted = new Map();
  for (const id of ids) {
    const f = raw.map((s, i) => fit(id, s, i === 0 ? r.incipit : null));
    if (f.every(Boolean)) fitted.set(id, f);
  }
  // One candidate whose verses exist decides it; only a real tie (e.g. both
  // 1 and 2 Corinthians have chapter 7, verses 1–11) needs the incipit.
  let id = fitted.size === 1 ? [...fitted.keys()][0] : null;
  if (fitted.size > 1) {
    const by = [...fitted].filter(([x, f]) => incipitMatches(x, f[0].chapter, f[0].start ?? 1, r.incipit));
    id = by.length === 1 ? by[0][0] : null;
    if (id) stats.disambiguated++;
  }
  if (!id) return null;
  return fitted.get(id).map((s) => ({
    ref: `${id} ${s.chapter}`, book: id, chapter: s.chapter,
    ...(s.start != null ? { start: s.start } : {}),
    ...(s.end != null ? { end: s.end } : {}),
    ...(s.toEnd ? { toEnd: true } : {}),
    raw: `${r.book} ${r.citation}`,
  }));
}

const STORE_SLOT = { msbak: 'misbak', gospel: 'gospel', pauline: 'pauline', catholic: 'catholic', acts: 'acts' };

/** A whole service → {misbak, gospel, pauline, catholic, acts}, verified. */
function convert(service, fallback = {}, where = '') {
  const out = {};
  for (const [from, to] of Object.entries(STORE_SLOT)) {
    const src = service?.[from] ?? [];
    if (!src.length) continue;
    const refs = [];
    let bad = false;
    for (const r of src) {
      const got = toRefs(r);
      if (got) { refs.push(...got); stats.ok++; } else bad = true;
    }
    if (bad && fallback[to]?.length) {
      out[to] = fallback[to];
      stats.fellBack++;
      continue;
    }
    // Both sources cite this slot but disagree: the book's transcription can
    // misread a numeral (ነሐሴ ፳፯: Jn 12:25 for 12:26) and the PDF can carry the
    // wrong chapter (ነሐሴ ፳፩: Mt 2:1 for 25:1). Let the book's own incipit
    // decide; when it confirms neither or both, the book stands.
    const pdf0 = fallback[to]?.[0], book0 = refs[0], inc = src[0]?.incipit;
    if (pdf0 && book0 && inc && (pdf0.book !== book0.book || pdf0.chapter !== book0.chapter ||
        (pdf0.start ?? 1) !== (book0.start ?? 1))) {
      const okBook = incipitMatches(book0.book, book0.chapter, book0.start ?? 1, inc);
      const okPdf = incipitMatches(pdf0.book, pdf0.chapter, pdf0.start ?? 1, inc);
      if (okPdf && !okBook) {
        out[to] = fallback[to];
        stats.incipitChosePdf.push(`${where} ${to}: ${book0.book} ${book0.chapter}:${book0.start} → ${pdf0.book} ${pdf0.chapter}:${pdf0.start}`);
        continue;
      }
    }
    if (bad) stats.dropped.push(`${where} ${to}: ${src.map((r) => `${r.book} ${r.citation}`).join('; ')}`);
    if (refs.length) out[to] = refs;
  }
  return out;
}

const clean = (t) => (t ?? '').replace(/\s*።\s*$/, '').replace(/^[፩-፼]+\s+/, '').trim();
/** "ዘእግዝእትነ ። (ጐሥዓ)" → "ዘእግዝእትነ (ጐሥዓ)" — the book's stops mid-name read as noise. */
const cleanAnaphora = (t) => clean(t).replace(/\s*።\s*/g, ' ').trim();

/* ── 1. the fixed-date days ──────────────────────────────────────────── */

export function mergeDays(days) {
  const daily = JSON.parse(readFileSync(join(STORE, 'daily.json'), 'utf8'));
  for (const d of daily) {
    const [dd, mm] = d.date.split('-');
    const key = `${mm}-${dd}`;
    const day = days[key];
    if (!day) continue;
    const pdf = day.qidase ?? {};
    const qidase = convert(d.kidassie, pdf, key);
    const pdfGospel = (pdf.gospel ?? []).map((r) => `${r.book} ${r.chapter}:${r.start ?? ''}`).join(',');
    const newGospel = (qidase.gospel ?? []).map((r) => `${r.book} ${r.chapter}:${r.start ?? ''}`).join(',');
    if (pdfGospel && newGospel && pdfGospel !== newGospel) {
      stats.gospelChanged.push(`${key}: ${pdfGospel} → ${newGospel}`);
    }
    // Keep the PDF's slots the book leaves empty, so nothing that showed before
    // disappears (the PDF's `other` column, a Gospel on a day the book omits).
    day.qidase = { ...pdf, ...qidase };
    day.title = clean(d.title);
    if (d.kidassie?.anaphora) day.anaphoraName = cleanAnaphora(d.kidassie.anaphora);
    const negh = convert(d.negh, {}, `${key} negh`);
    const serk = convert(d.serk, {}, `${key} serk`);
    if (Object.keys(negh).length) day.negh = negh;
    if (Object.keys(serk).length) day.serk = serk;
  }
}

/* ── 2. readings that move with ፋሲካ ──────────────────────────────────── */

// Offsets in days from ፋሲካ (Easter Sunday), in the order the book prints its
// ፪ "movable feasts" part. ጾመ ሕርቃል is the first week of ዐቢይ ጾም; the forty
// days proper start the Monday after ቅድስት and end on the Friday of ተዕዒና.
const WEEKDAY_OFFSETS = [
  -69, -68, -67,                       // ነነዌ ሰኑይ–ረቡዕ
  -55, -54, -53, -52, -51, -50,        // ጾመ ሕርቃል ሰኑይ–ቀዳሚት
  -48, -47, -46, -45, -44, -43,        // ቅድስት
  -41, -40, -39, -38, -37, -36,        // ምኵራብ
  -34, -33, -32, -31, -30, -29,        // መጻጕዕ
  -27, -26, -25, -24, -23, -22,        // ደብረ ዘይት
  -20, -19, -18, -17, -16, -15,        // ገብር ኄር
  -13, -12, -11, -10,                  // ኒቆዲሞስ ሰኑይ–ሐሙስ
  -9,                                  // ዓርብ ተፍጻሜተ ጾም ፵ (ተዕዒና)
  -8,                                  // ቀዳሚት
  24,                                  // ርክበ ካህናት (ረቡዕ)
  39,                                  // ዕርገት (ሐሙስ)
  50,                                  // ሰኑይ ሣኒታ ጰራቅሊጦስ — ጾመ ሐዋርያት
  null,                                // ዕለተ ምህላ — called, not dated
];

// Day-of-week words the book uses, Sunday = 0. Used to assert that every
// offset above lands on the weekday its own title names.
const WEEKDAY_WORDS = [['እሑድ'], ['ሰኑይ'], ['ሠሉስ'], ['ረቡዕ'], ['ሐሙስ'], ['ዓርብ'], ['ቀዳሚት']];

// Sundays whose date follows from ፋሲካ alone. The rest of the book's Sunday
// cycle depends on conditions ("if feast X falls on a Sunday…") and is left to
// the daily table.
const SUNDAYS = [
  { match: 'ዘዘወረደ', offset: -56, name: 'ዘወረደ' },
  { match: 'ዘቅድስት', offset: -49, name: 'ቅድስት' },
  { match: 'ዘምኵራብ', offset: -42, name: 'ምኵራብ' },
  { match: 'ዘመፃጕዕ', offset: -35, name: 'መፃጕዕ' },
  { match: 'ዘደብረ ዘይት', offset: -28, name: 'ደብረ ዘይት' },
  { match: 'ዘገብረ ኄር', offset: -21, name: 'ገብር ኄር' },
  { match: 'ዘኒቆዲሞስ', offset: -14, name: 'ኒቆዲሞስ' },
  { match: 'በትንሣኤ እሑድ', offset: 0, name: 'ትንሣኤ' },
  { match: 'ዘእሑድ እምድኅረ ትንሣኤ', offset: 7, name: 'ዳግም ትንሣኤ' },
];

// ጾመ ነቢያት Sundays: ስብከት is the Sunday that falls on ታኅሣሥ 7–13, then
// ብርሃን and ኖላዊ follow a week apart.
const ADVENT = [
  { match: 'እምስብከት', week: 0, name: 'ስብከት' },
  { match: 'እምብርሃን', week: 1, name: 'ብርሃን' },
  { match: 'እምኖላዊ', week: 2, name: 'ኖላዊ' },
];

export function buildMovable() {
  const movable = JSON.parse(readFileSync(join(STORE, 'movable.json'), 'utf8'));
  const sundays = JSON.parse(readFileSync(join(STORE, 'sundays.json'), 'utf8'));
  if (movable.length !== WEEKDAY_OFFSETS.length) {
    throw new Error(`movable part has ${movable.length} sections, offsets table expects ${WEEKDAY_OFFSETS.length}`);
  }

  const entries = [];
  movable.forEach((s, i) => {
    const offset = WEEKDAY_OFFSETS[i];
    if (offset == null) return;
    const dow = ((offset % 7) + 7) % 7;
    const named = WEEKDAY_WORDS.findIndex((ws) => ws.some((w) => s.title.includes(w)));
    if (named >= 0 && named !== dow) {
      throw new Error(`movable #${i} "${s.title}" names weekday ${named} but offset ${offset} lands on ${dow}`);
    }
    entries.push({
      id: `fasika${offset >= 0 ? '+' : ''}${offset}`,
      title: clean(s.title),
      rule: { fasika: offset },
      ...section(s.kidassie, s.negh, s.serk, `movable #${i}`),
    });
  });

  for (const sun of SUNDAYS) {
    // ዘወረደ is printed as two consecutive sections (Epistles, then Gospel).
    const found = sundays.filter((s) => (s.period ?? '').includes(sun.match) && s.readings);
    if (!found.length) throw new Error(`Sunday "${sun.name}" not found in sundays.json`);
    const readings = Object.assign({}, ...found.map((s) => s.readings));
    entries.push({
      id: `fasika${sun.offset >= 0 ? '+' : ''}${sun.offset}`,
      title: `${sun.name} (እሑድ)`,
      rule: { fasika: sun.offset },
      ...section(readings, null, null, `sunday ${sun.name}`),
    });
  }

  for (const a of ADVENT) {
    const s = sundays.find((x) => (x.period ?? '').startsWith(a.match) && x.readings);
    if (!s) throw new Error(`Sunday "${a.name}" not found in sundays.json`);
    entries.push({
      id: `advent+${a.week}`,
      title: `${a.name} (እሑድ)`,
      rule: { advent: a.week },
      ...section(s.readings, null, null, `sunday ${a.name}`),
    });
  }
  return entries;
}

function section(kidassie, negh, serk, where) {
  const out = { qidase: convert(kidassie, {}, where) };
  if (kidassie?.anaphora) out.anaphoraName = cleanAnaphora(kidassie.anaphora);
  const n = negh && convert(negh, {}, `${where} negh`);
  const s = serk && convert(serk, {}, `${where} serk`);
  if (n && Object.keys(n).length) out.negh = n;
  if (s && Object.keys(s).length) out.serk = s;
  return out;
}

export const SOURCE = existsSync(join(STORE, 'SOURCE-COMMIT.txt'))
  ? readFileSync(join(STORE, 'SOURCE-COMMIT.txt'), 'utf8').trim().split('\n')[1]
  : null;
