// The verse bot's two message views, shared by the daily broadcast
// (telegram-verse), /today and the "Read full chapter" button (telegram-webhook):
//   • verse view   — the day's verse, a "📖 Read full chapter" button, share.
//   • chapter view — the verse's whole chapter with that verse in bold, paged
//                    to fit Telegram's 4096-char limit, and "Show verse only".
// The button only carries the reference (callback_data is capped at 64 bytes);
// the chapter is loaded when someone taps, so old messages keep working.

const BIBLE_STATIC = "https://amharic-bible-eta.vercel.app/bible";

export type Ref = { book: number; chapter: number; verse: number };

export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

type Book = { title?: string; chapters?: { verses?: string[] }[] };

export async function fetchBook(book: number): Promise<Book | null> {
  try {
    const res = await fetch(`${BIBLE_STATIC}/${String(book).padStart(2, "0")}.json`);
    return await res.json();
  } catch (_) {
    return null;
  }
}

export function bookTitle(b: Book, book: number): string {
  return b.title ?? `Book ${book}`;
}

// Merged verses: the am-2000 source lost some verse boundaries, leaving empty
// verses whose text sits inside the previous one. Never print a bare number —
// fold them into "N-M" rows. Mirrors web/src/lib/verseRows.ts.
type VerseRow = { start: number; end: number; label: string; text: string };

export function verseRows(verses: string[]): VerseRow[] {
  const rows: VerseRow[] = [];
  let start: number | null = null;
  verses.forEach((t, i) => {
    const n = i + 1;
    if (start == null) start = n;
    if (!t.trim()) {
      const last = rows[rows.length - 1];
      if (last && start === n) {
        last.end = n;
        last.label = `${last.start}-${n}`;
        start = null;
      }
    } else {
      rows.push({ start, end: n, label: start === n ? `${n}` : `${start}-${n}`, text: t });
      start = null;
    }
  });
  return rows;
}

// Plain-text budget per page (Telegram counts 4096 chars after HTML parsing);
// headroom for the header and footer.
const PAGE_CHARS = 3600;

/** Split a chapter into pages of whole rows, each under PAGE_CHARS. */
export function paginate(rows: VerseRow[]): VerseRow[][] {
  const pages: VerseRow[][] = [];
  let page: VerseRow[] = [];
  let size = 0;
  for (const row of rows) {
    const len = row.label.length + 1 + row.text.length + 2;
    if (page.length > 0 && size + len > PAGE_CHARS) {
      pages.push(page);
      page = [];
      size = 0;
    }
    page.push(row);
    size += len;
  }
  if (page.length > 0) pages.push(page);
  return pages;
}

export type View = { text: string; reply_markup?: unknown };

function footer(botLink: string): string {
  return botLink ? `\n\n<a href="${botLink}">የዕለቱ ቃል</a>` : "";
}

// "Share verse" → Telegram's native share sheet, prefilled with the verse + a
// link to the bot. Cap the ENCODED length — Amharic percent-encodes at
// ~9 bytes/char and Telegram rejects reply markup over a few KB.
function shareButton(ref: string, text: string, botLink: string) {
  let shareText = `📖 ${ref}\n\n${text}`;
  let encoded = encodeURIComponent(shareText);
  if (encoded.length > 3000) {
    shareText = shareText.slice(0, Math.floor((shareText.length * 3000) / encoded.length) - 1) + "…";
    encoded = encodeURIComponent(shareText);
  }
  const url = `https://t.me/share/url?url=${encodeURIComponent(botLink || "https://t.me")}&text=${encoded}`;
  return { text: "📤 Share verse", url };
}

const refData = (r: Ref) => `${r.book}:${r.chapter}:${r.verse}`;

/** Parse "c:B:C:V:P" (chapter page P) or "v:B:C:V" (back to the verse). */
export function parseCallback(data: string): { kind: "c" | "v"; ref: Ref; page: number } | null {
  const m = /^([cv]):(\d{1,3}):(\d{1,3}):(\d{1,3})(?::(\d{1,2}))?$/.exec(data);
  if (!m) return null;
  return {
    kind: m[1] as "c" | "v",
    ref: { book: +m[2], chapter: +m[3], verse: +m[4] },
    page: m[5] ? +m[5] : 0,
  };
}

export function verseView(ref: Ref, label: string, text: string, botUser: string): View {
  const botLink = botUser ? `https://t.me/${botUser}` : "";
  const keyboard: unknown[][] = [[{ text: "📖 ሙሉ ምዕራፉን አንብብ", callback_data: `c:${refData(ref)}:0` }]];
  if (botUser) keyboard.push([shareButton(label, text, botLink)]);
  return {
    text: `📖 <b>${esc(label)}</b>\n\n${esc(text)}${footer(botLink)}`,
    reply_markup: { inline_keyboard: keyboard },
  };
}

/**
 * The chapter view, page `page` (0-based). With no explicit page the one
 * holding the day's verse is shown, so long chapters open where it is.
 */
export function chapterView(
  ref: Ref, b: Book, botUser: string, page: number | null,
): View | null {
  const verses = b.chapters?.[ref.chapter - 1]?.verses;
  const verseText = verses?.[ref.verse - 1];
  if (!verses || !verseText) return null;
  const pages = paginate(verseRows(verses));
  const own = pages.findIndex((p) => p.some((r) => r.start <= ref.verse && ref.verse <= r.end));
  const i = Math.min(Math.max(page ?? own, 0), pages.length - 1);
  const title = bookTitle(b, ref.book);
  const botLink = botUser ? `https://t.me/${botUser}` : "";

  // The day's verse stands out in bold with an underlined number.
  const body = pages[i].map((r) =>
    r.start <= ref.verse && ref.verse <= r.end
      ? `<b><u>${r.label}</u> ${esc(r.text)}</b>`
      : `${r.label} ${esc(r.text)}`
  ).join("\n\n");
  const pageNote = pages.length > 1 ? ` (${i + 1}/${pages.length})` : "";

  const keyboard: unknown[][] = [];
  if (pages.length > 1) {
    const nav = [];
    if (i > 0) nav.push({ text: "◀", callback_data: `c:${refData(ref)}:${i - 1}` });
    nav.push({ text: `${i + 1}/${pages.length}`, callback_data: `c:${refData(ref)}:${i}` });
    if (i < pages.length - 1) nav.push({ text: "▶", callback_data: `c:${refData(ref)}:${i + 1}` });
    keyboard.push(nav);
  }
  keyboard.push([{ text: "⬆️ ጥቅሱን ብቻ አሳይ", callback_data: `v:${refData(ref)}` }]);
  if (botUser) keyboard.push([shareButton(`${title} ${ref.chapter}:${ref.verse}`, verseText, botLink)]);

  return {
    text: `📖 <b>${esc(title)} ${ref.chapter}</b>${pageNote}\n\n${body}${footer(botLink)}`,
    reply_markup: { inline_keyboard: keyboard },
  };
}
