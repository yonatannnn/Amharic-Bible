// deno test --no-config --allow-env --allow-read supabase/functions/_shared/gitsawe_test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  chunk, dayLine, ethiopianToJDN, numbered, fasikaJDN, gregorianToEthiopian, jdnToEthiopian, movableFor,
} from "./gitsawe.ts";
import GITSAWE_DATA from "./gitsawe-data.json" with { type: "json" };

const DATA = GITSAWE_DATA as unknown as {
  days: Record<string, any>;
  movable: { id: string; title: string; rule: { fasika?: number; advent?: number }; qidase: any }[];
};

const g2j = (y: number, m: number, d: number) => ethiopianToJDN(gregorianToEthiopian(y, m, d));

Deno.test("Ethiopian ⇄ JDN round-trips across several years", () => {
  const start = g2j(2023, 1, 1);
  for (let j = start; j < start + 365 * 6; j++) {
    assertEquals(ethiopianToJDN(jdnToEthiopian(j)), j);
  }
});

Deno.test("ፋሲካ matches the published dates", () => {
  // EOTC ፋሲካ = Orthodox Easter.
  const known: [number, number, number][] = [
    [2023, 4, 16], [2024, 5, 5], [2025, 4, 20], [2026, 4, 12], [2027, 5, 2], [2028, 4, 16],
  ];
  for (const [y, m, d] of known) assertEquals(fasikaJDN(y), g2j(y, m, d), `${y}`);
});

Deno.test("Nov 30 2026 is ኅዳር ፳፩ with no movable override; the book gives Mt 21:42", () => {
  const e = gregorianToEthiopian(2026, 11, 30);
  assertEquals([e.month, e.day], [3, 21]);
  assertEquals(movableFor(ethiopianToJDN(e)), null);
  const g = DATA.days["03-21"].qidase.gospel[0];
  assertEquals([g.book, g.chapter, g.start], ["MAT", 21, 42]);
  assert(DATA.days["03-21"].title.startsWith("ጽዮን"));
});

Deno.test("2027: ነነዌ, ዘወረደ, ትንሣኤ and ዕርገት land on the right days", () => {
  // ፋሲካ 2027 = May 2.
  assertEquals(movableFor(g2j(2027, 2, 22))?.title, "ዘነነዌ ሰኑይ");
  assertEquals(movableFor(g2j(2027, 3, 7))?.title, "ዘወረደ (እሑድ)");
  assertEquals(movableFor(g2j(2027, 3, 8))?.title, "በጾመ ሕርቃል ዘሰኑይ");
  assertEquals(movableFor(g2j(2027, 5, 2))?.title, "ትንሣኤ (እሑድ)");
  assert(movableFor(g2j(2027, 6, 10))?.title.includes("ዕርገት"));
  // Holy Week is not in this part of the book: the fixed day stands.
  assertEquals(movableFor(g2j(2027, 4, 28)), null);
});

Deno.test("ጾመ ነቢያት Sundays: ስብከት on ታኅሣሥ 7–13, then ብርሃን, ኖላዊ", () => {
  // ታኅሣሥ 11, 2019 EC = Sunday Dec 20 2026.
  assertEquals(movableFor(g2j(2026, 12, 20))?.title, "ስብከት (እሑድ)");
  assertEquals(movableFor(g2j(2026, 12, 27))?.title, "ብርሃን (እሑድ)");
  assertEquals(movableFor(g2j(2027, 1, 3))?.title, "ኖላዊ (እሑድ)");
  assertEquals(movableFor(g2j(2026, 12, 13)), null); // still አስተምህሮ
  assertEquals(movableFor(g2j(2026, 12, 21)), null); // a Monday
});

Deno.test("every Sunday rule hits a Sunday and every weekday rule its weekday", () => {
  for (let y = 2024; y <= 2040; y++) {
    const f = fasikaJDN(y);
    assertEquals((f + 1) % 7, 0, `ፋሲካ ${y} is a Sunday`);
    for (const m of DATA.movable) {
      if (m.rule.fasika == null) continue;
      assertEquals(movableFor(f + m.rule.fasika)?.id, m.id, `${y} ${m.title}`);
    }
  }
});

Deno.test("every movable entry and every fixed day carries a Qidase Gospel", () => {
  for (const m of DATA.movable) assert(m.qidase.gospel?.length, m.title);
  const missing = Object.entries(DATA.days)
    .filter(([, d]) => !d.qidase?.gospel?.length).map(([k]) => k).sort();
  // The PDF tables left ጥቅምት ፳፭, ጥር ፯ and የካቲት ፳፫ blank; the printed book fills them.
  assertEquals(missing, []);
});

Deno.test("dayLine prefers the feast, shortens long titles", () => {
  assertEquals(dayLine({ dateLabel: "ኅዳር ፳፩", feast: null, title: null }), "ኅዳር ፳፩");
  assertEquals(dayLine({ dateLabel: "መጋቢት ፩", feast: "ቅድስት (እሑድ)", title: "x" }), "መጋቢት ፩ · ቅድስት (እሑድ)");
  const long = dayLine({ dateLabel: "ኅዳር ፳፪", feast: null, title: "ቆዝሞስ ወድምያኖስ ".repeat(10) });
  assert(long.endsWith(" …") && long.length < 90);
});

Deno.test("long readings split under Telegram's limit on verse boundaries", () => {
  const verses = Array.from({ length: 60 }, (_, i) => ({ n: i + 1, t: "ቃል ".repeat(40) + "።" }));
  const parts = chunk(numbered(verses));
  assert(parts.length > 1);
  for (const p of parts) {
    assert(p.length <= 4096);
    assert(p.startsWith("<b>"), "each part starts at a verse");
  }
  // An empty (merged) verse folds into the previous number, never printed bare.
  const folded = numbered([{ n: 1, t: "ሀ" }, { n: 2, t: "" }, { n: 3, t: "ለ" }]);
  assertEquals(folded, "<b>1-2</b> ሀ\n<b>3</b> ለ");
});
