// Today's ግጻዌ reading, resolved to Amharic text.
//
// Both the lectionary and the Bible text come from the static JSON the web app
// serves, so the bot, the site and the mobile app all read the same source.

const SITE = Deno.env.get("SITE_URL") ?? "https://amharic-bible-eta.vercel.app";

// The lectionary and the canon map ride with the function rather than being
// fetched from the site: they are small, they change only when the parser is
// re-run, and bundling them means the bot works before the web app ships them.
// Verse TEXT still comes from the site — too large to bundle, and it is the
// same source the web and mobile apps read.
import GITSAWE_DATA from "./gitsawe-data.json" with { type: "json" };
import CANON_DATA from "./canon-data.json" with { type: "json" };

/* ── Ethiopian calendar (mirrors web/src/lib/ethiopic.ts) ─────────────── */

const JD_EPOCH_AMETE_MIHRET = 1723856;

export type EthiopianDate = { year: number; month: number; day: number };

function gregorianToJDN(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return day + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4)
       - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
}

export function gregorianToEthiopian(y: number, m: number, d: number): EthiopianDate {
  return jdnToEthiopian(gregorianToJDN(y, m, d));
}

export function ethiopianToJDN(e: EthiopianDate): number {
  return JD_EPOCH_AMETE_MIHRET + 365 * e.year + Math.floor(e.year / 4)
       + 30 * e.month + e.day - 31;
}

export function jdnToEthiopian(jdn: number): EthiopianDate {
  const r = (jdn - JD_EPOCH_AMETE_MIHRET) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  const year = 4 * Math.floor((jdn - JD_EPOCH_AMETE_MIHRET) / 1461)
             + Math.floor(r / 365) - Math.floor(r / 1460);
  return { year, month: Math.floor(n / 30) + 1, day: (n % 30) + 1 };
}

/* ── the movable year: ፋሲካ and the ጾመ ነቢያት Sundays ───────────────────── */

/** ፋሲካ (EOTC Easter = Julian-computus Easter) of a Gregorian year, as a JDN. */
export function fasikaJDN(year: number): number {
  // Meeus' Julian Easter, which the ባሕረ ሐሳብ yields too.
  const a = year % 4, b = year % 7, c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  // Julian calendar date → JDN.
  const A = Math.floor((14 - month) / 12);
  const Y = year + 4800 - A, M = month + 12 * A - 3;
  return day + Math.floor((153 * M + 2) / 5) + 365 * Y + Math.floor(Y / 4) - 32083;
}

/** Gregorian year of a JDN (Fliegel–Van Flandern). */
function jdnToGregorianYear(jdn: number): number {
  const a = jdn + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  return 100 * b + d - 4800 + Math.floor(m / 10);
}

type Movable = {
  id: string; title: string; rule: { fasika?: number; advent?: number };
  qidase: Record<string, any>; anaphoraName?: string;
};
const MOVABLE = ((GITSAWE_DATA as { movable?: Movable[] }).movable ?? []);

/**
 * The movable reading that replaces the fixed-date one on this day, if any:
 * ነነዌ, the weekdays and Sundays of ዐቢይ ጾም, ትንሣኤ, ርክበ ካህናት, ዕርገት,
 * ጰራቅሊጦስ (all counted from ፋሲካ), and ስብከት/ብርሃን/ኖላዊ (the Sunday on
 * ታኅሣሥ 7–13 and the two after it).
 */
export function movableFor(jdn: number): Movable | null {
  const offset = jdn - fasikaJDN(jdnToGregorianYear(jdn));
  const byFasika = MOVABLE.find((m) => m.rule.fasika === offset);
  if (byFasika) return byFasika;
  if ((jdn + 1) % 7 !== 0) return null; // JDN % 7 === 6 is a Sunday
  for (const m of MOVABLE) {
    if (m.rule.advent == null) continue;
    const e = jdnToEthiopian(jdn - 7 * m.rule.advent);
    if (e.month === 4 && e.day >= 7 && e.day <= 13) return m;
  }
  return null;
}

/** The Addis day (UTC+3), the same boundary the app and the other cron use. */
export function todayInAddis(): EthiopianDate {
  const n = new Date(Date.now() + 3 * 3600 * 1000);
  return gregorianToEthiopian(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate());
}

export const ETHIOPIAN_MONTHS = [
  "መስከረም", "ጥቅምት", "ኅዳር", "ታኅሣሥ", "ጥር", "የካቲት", "መጋቢት",
  "ሚያዝያ", "ግንቦት", "ሰኔ", "ሐምሌ", "ነሐሴ", "ጳጉሜን",
];

const GEEZ_ONES = ["", "፩", "፪", "፫", "፬", "፭", "፮", "፯", "፰", "፱"];
const GEEZ_TENS = ["", "፲", "፳", "፴", "፵", "፶", "፷", "፸", "፹", "፺"];
export const geez = (n: number) =>
  n <= 0 || n >= 100 ? String(n) : GEEZ_TENS[Math.floor(n / 10)] + GEEZ_ONES[n % 10];

export const ethiopianLabel = (e: EthiopianDate) =>
  `${ETHIOPIAN_MONTHS[e.month - 1]} ${geez(e.day)}`;

/**
 * "ኅዳር ፳፩ · ጽዮን …" — the date, then why the day matters: the movable
 * feast when one set the readings, else the book's title for the day.
 * Titles can list half a dozen saints; keep the line short.
 */
export function dayLine(g: { dateLabel: string; feast: string | null; title: string | null }) {
  const what = g.feast ?? g.title;
  if (!what) return g.dateLabel;
  const short = what.length > 70 ? what.slice(0, what.lastIndexOf(" ", 70)) + " …" : what;
  return `${g.dateLabel} · ${short}`;
}

/* ── the lectionary ───────────────────────────────────────────────────── */

type Ref = {
  book: string; chapter: number;
  start?: number; end?: number; toEnd?: boolean; list?: number[];
};

export type Verse = { n: number; t: string };

export type Reading = {
  slot: string;
  label: string;      // "የዮሐንስ ወንጌል 15:12-27"
  bookNum: number;
  chapter: number;
  /** Verses with their real numbers, so the bot can number them as the app does. */
  verses: Verse[];
  text: string;       // the same verses joined, for share links
};

export const SLOT_LABELS: Record<string, string> = {
  gospel: "ወንጌል", pauline: "ጳውሎስ", catholic: "ተከታታይ",
  acts: "ሐዋርያት ሥራ", misbak: "ምስባክ", other: "ተጨማሪ",
};

const CANON = CANON_DATA as { id: string; num: number; name: string }[];
const NUM_BY_ID = new Map(CANON.map((b) => [b.id, b.num]));
const NAME_BY_NUM = new Map(CANON.map((b) => [b.num, b.name]));

const bookCache = new Map<number, { title: string; chapters: { verses: string[] }[] }>();
async function getBook(num: number) {
  if (bookCache.has(num)) return bookCache.get(num)!;
  const b = await (await fetch(`${SITE}/bible/${String(num).padStart(2, "0")}.json`)).json();
  bookCache.set(num, b);
  return b;
}

async function resolve(ref: Ref, slot: string): Promise<Reading | null> {
  const bookNum = NUM_BY_ID.get(ref.book);
  if (!bookNum) return null;
  let book;
  try { book = await getBook(bookNum); } catch { return null; }
  const ch = book.chapters?.[ref.chapter - 1];
  if (!ch) return null;

  const all: { n: number; t: string }[] =
    ch.verses.map((t: string, i: number) => ({ n: i + 1, t }));
  let picked = all;
  if (ref.list?.length) {
    const want = new Set(ref.list);
    picked = all.filter((v) => want.has(v.n));
  } else if (ref.start != null) {
    const hi = ref.toEnd ? Infinity : (ref.end ?? ref.start);
    picked = all.filter((v) => v.n >= ref.start! && v.n <= hi);
  }
  if (!picked.length) return null;

  const name = NAME_BY_NUM.get(bookNum) ?? ref.book;
  const range = picked.length === 1
    ? `${ref.chapter}:${picked[0].n}`
    : `${ref.chapter}:${picked[0].n}-${picked[picked.length - 1].n}`;
  return {
    slot,
    label: `${name} ${range}`,
    bookNum,
    chapter: ref.chapter,
    verses: picked,
    text: picked.map((v) => v.t).filter((t) => t.trim()).join(" "),
  };
}

export type TodaysGitsawe = {
  date: EthiopianDate;
  dateLabel: string;
  /** The book's title for the day, e.g. "ጽዮን ወተዝካረ በዓላ ለእግዝእትነ ማርያም …". */
  title: string | null;
  /** Set when a movable reading (Lent, ትንሣኤ, ስብከት …) replaced the fixed one. */
  feast: string | null;
  anaphora: number | null;
  anaphoraName: string | null;
  gospel: Reading | null;
  others: Reading[];
  sinksar: string[];
};

/**
 * A Gospel that crosses a chapter break (consecutive chapters of one book)
 * as one reading. Anything else — the book occasionally lists a second,
 * alternative Gospel — keeps only the first, as before.
 */
async function resolveAll(refs: Ref[], slot: string): Promise<Reading | null> {
  const run = [refs[0]];
  for (const r of refs.slice(1)) {
    const prev = run[run.length - 1];
    if (r.book !== prev.book || r.chapter !== prev.chapter + 1) break;
    run.push(r);
  }
  const parts = (await Promise.all(run.map((r) => resolve(r, slot)))).filter(Boolean) as Reading[];
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];
  const first = parts[0], last = parts[parts.length - 1];
  const name = first.label.slice(0, first.label.lastIndexOf(" "));
  return {
    slot,
    label: `${name} ${first.chapter}:${first.verses[0].n}-${last.chapter}:${last.verses[last.verses.length - 1].n}`,
    bookNum: first.bookNum,
    chapter: first.chapter,
    verses: parts.flatMap((p) => p.verses),
    text: parts.map((p) => p.text).join(" "),
  };
}

/**
 * The day's readings, or null if the day is missing from the data. `when`
 * defaults to today in Addis; pass a full Ethiopian date (year included) to
 * get that day's movable readings too — with year 0 only the fixed table is
 * consulted.
 */
export async function todaysGitsawe(when?: EthiopianDate): Promise<TodaysGitsawe | null> {
  const date = when ?? todayInAddis();
  const key = `${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
  const day = (GITSAWE_DATA as { days: Record<string, unknown> })
    .days?.[key] as Record<string, any> | undefined;
  if (!day) return null;

  // A movable reading replaces the whole Qidase set for the day; the fixed
  // day still supplies its title and ስንክሳር (the commemoration does not move).
  const movable = date.year > 0 ? movableFor(ethiopianToJDN(date)) : null;
  const qidase = movable?.qidase?.gospel?.length ? movable.qidase : day.qidase ?? {};

  const gospel = qidase.gospel?.length ? await resolveAll(qidase.gospel, "gospel") : null;

  const others: Reading[] = [];
  for (const slot of ["pauline", "catholic", "acts", "misbak"]) {
    for (const r of qidase[slot] ?? []) {
      const got = await resolve(r, slot);
      // The book sometimes prints the same psalm twice (ትንሣኤ).
      if (got && !others.some((o) => o.label === got.label)) others.push(got);
    }
  }

  return {
    date,
    dateLabel: ethiopianLabel(date),
    title: day.title ?? null,
    feast: movable && qidase === movable.qidase ? movable.title : null,
    anaphora: movable && qidase === movable.qidase ? null : day.anaphora ?? null,
    anaphoraName: (movable && qidase === movable.qidase ? movable.anaphoraName : day.anaphoraName) ?? null,
    gospel,
    others,
    sinksar: (day.sinksar ?? []).map((s: { title: string }) => s.title),
  };
}

/* ── message formatting, shared by the daily broadcast and /today ─── */

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Render verses the way the app does: one verse per line, its real number
 * bolded in front of the text. Telegram has no superscript, so bold is the
 * closest marker. A single newline, not a blank line — a blank line between
 * every verse spreads a 16-verse reading over a whole screen.
 */
export const numbered = (verses: Verse[]) => {
  // Fold the am-2000 "empty verses" (lost verse boundaries: verse N holds
  // N+1's text) into the verse that carries their text — never print a bare
  // number with nothing after it.
  const rows: { start: number; end: number; t: string }[] = [];
  let start: number | null = null;
  for (const v of verses) {
    if (start == null) start = v.n;
    if (!v.t.trim()) {
      const last = rows[rows.length - 1];
      if (last && start === v.n) { last.end = v.n; start = null; }
    } else {
      rows.push({ start, end: v.n, t: v.t });
      start = null;
    }
  }
  return rows
    .map((r) => `<b>${r.start === r.end ? r.start : `${r.start}-${r.end}`}</b> ${esc(r.t)}`)
    .join("\n");
};

// Telegram rejects anything over 4096 characters. The Gospel often runs to the
// end of a chapter, so split on sentence boundaries rather than truncating —
// people should get the whole reading, as they would hear it.
const LIMIT = 3900;
export function chunk(text: string): string[] {
  if (text.length <= LIMIT) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > LIMIT) {
    // Prefer a verse boundary so a number never gets split from its verse.
    let cut = rest.lastIndexOf("\n", LIMIT);
    if (cut < LIMIT * 0.5) cut = rest.lastIndexOf("።", LIMIT);
    if (cut < LIMIT * 0.5) cut = rest.lastIndexOf(" ", LIMIT);
    if (cut < LIMIT * 0.5) cut = LIMIT;
    out.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}
