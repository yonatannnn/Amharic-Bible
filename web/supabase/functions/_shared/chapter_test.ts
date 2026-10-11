import { chapterView, paginate, parseCallback, verseRows, verseView } from "./chapter.ts";

function assert(value: unknown, message: string) {
  if (!value) throw new Error(message);
}

const ref = { book: 43, chapter: 3, verse: 16 };
// deno-lint-ignore no-explicit-any
const buttons = (view: { reply_markup?: any }) => view.reply_markup.inline_keyboard.flat();

Deno.test("merged (empty) verses fold into N-M rows, never bare numbers", () => {
  const rows = verseRows(["a", "b", "", "d"]);
  assert(rows.map((r) => r.label).join(",") === "1,2-3,4", "wrong labels");
});

Deno.test("callback data round-trips and rejects junk", () => {
  assert(parseCallback("c:43:3:16:2")?.page === 2, "chapter page not parsed");
  assert(parseCallback("v:43:3:16")?.kind === "v", "verse callback not parsed");
  assert(parseCallback("c:43:3") === null && parseCallback("x:1:1:1") === null, "junk accepted");
});

Deno.test("verse view links to the chapter and keeps share", () => {
  const view = verseView(ref, "ዮሐንስ 3:16", "text <b>", "verse_bot");
  const b = buttons(view);
  assert(b[0].callback_data === "c:43:3:16:0", "chapter button missing");
  assert(b.some((x: { url?: string }) => x.url?.startsWith("https://t.me/share")), "share button missing");
  assert(view.text.includes("text &lt;b&gt;"), "verse text not escaped");
  for (const x of b) if (x.callback_data) assert(new TextEncoder().encode(x.callback_data).length <= 64, "callback too long");
});

Deno.test("chapter view bolds the day's verse and offers the way back", () => {
  const book = { title: "ዮሐንስ", chapters: [{}, {}, { verses: Array.from({ length: 20 }, (_, i) => `v${i + 1}`) }] };
  const view = chapterView(ref, book, "verse_bot", null)!;
  assert(view.text.includes("<b><u>16</u> v16</b>"), "day's verse not highlighted");
  assert(view.text.includes("\n\n15 v15"), "other verses missing");
  assert(buttons(view).some((x: { callback_data?: string }) => x.callback_data === "v:43:3:16"), "no way back");
  assert(!buttons(view).some((x: { text: string }) => x.text === "▶"), "short chapter should not page");
});

Deno.test("long chapters page under Telegram's limit and open on the verse's page", () => {
  const verses = Array.from({ length: 60 }, (_, i) => `${"ሀ".repeat(300)} ${i + 1}`);
  const pages = paginate(verseRows(verses));
  assert(pages.length > 1, "should page");
  const book = { title: "T", chapters: [{ verses }] };
  const at = { book: 1, chapter: 1, verse: 55 };
  const opened = chapterView(at, book, "", null)!;
  const own = pages.findIndex((p) => p.some((r) => r.start === 55)) + 1;
  assert(own > 1 && opened.text.includes(`(${own}/${pages.length})`), "should open on the verse's page");
  assert(opened.text.includes("<b><u>55</u>"), "verse not highlighted on its page");
  for (let p = 0; p < pages.length; p++) {
    const v = chapterView(at, book, "", p)!;
    assert(v.text.replace(/<[^>]+>/g, "").length < 4096, `page ${p} too long`);
  }
  const first = chapterView(at, book, "", 0)!;
  assert(buttons(first).some((x: { text: string }) => x.text === "▶"), "next button missing");
  assert(!buttons(first).some((x: { text: string }) => x.text === "◀"), "no prev on first page");
});
