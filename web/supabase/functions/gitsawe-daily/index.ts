// Sends today's ወንጌል (from the ግጻዌ lectionary) to every @wenngel_bot subscriber.
//
// Deploy:  supabase functions deploy gitsawe-daily --no-verify-jwt
// Secrets: GITSAWE_BOT_TOKEN, CRON_SECRET
//
// Body {}                 → today, to every active subscriber (the cron).
// Body {month, day}        → that Ethiopian day's FIXED readings.
// Body {year, month, day}  → that Ethiopian day, movable readings included.
// Body {date: "2027-03-15"} → that Gregorian day, movable readings included.
// Body {chat_id: 12345}    → send to ONLY that chat. Use this for testing:
//                            everyone else should hear from the bot once a
//                            day, at its hour, not whenever a test runs.

import { serviceClient, authorize } from "../_shared/auth.ts";
import {
  todaysGitsawe, gregorianToEthiopian, dayLine, numbered, chunk, SLOT_LABELS,
} from "../_shared/gitsawe.ts";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Send one message, honouring Telegram's rate limits: roughly 1 message per
 * second to a given chat and ~30/second overall. On a 429 Telegram tells us how
 * long to wait in `retry_after`; obey it and try once more, otherwise a busy
 * broadcast silently drops messages.
 */
async function send(token: string, chatId: number, text: string, replyMarkup?: unknown) {
  const body = JSON.stringify({
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: replyMarkup,
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (r.ok) return r;
    const j = await r.clone().json().catch(() => ({} as Record<string, unknown>));
    const retryAfter = (j as { parameters?: { retry_after?: number } })
      ?.parameters?.retry_after;
    if (r.status === 429 && retryAfter && attempt === 0) {
      await sleep((retryAfter + 1) * 1000);
      continue;
    }
    return r;
  }
  return new Response(null, { status: 429 });
}

async function botUsername(token: string): Promise<string> {
  try {
    const j = await (await fetch(`https://api.telegram.org/bot${token}/getMe`)).json();
    return j?.result?.username ?? "";
  } catch (_) {
    return "";
  }
}

Deno.serve(async (req) => {
  const supabase = serviceClient();
  if (!(await authorize(req, supabase))) return new Response("unauthorized", { status: 401 });

  const token = Deno.env.get("GITSAWE_BOT_TOKEN")!;
  try {
    const body = await req.json().catch(() => ({}));
    const iso = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date)
      ? body.date.split("-").map(Number) : null;
    const when = iso
      ? gregorianToEthiopian(iso[0], iso[1], iso[2])
      : body.month && body.day
      ? { year: Number(body.year ?? 0), month: Number(body.month), day: Number(body.day) }
      : undefined;

    const g = await todaysGitsawe(when);
    if (!g?.gospel) {
      // Every day has a Gospel since the printed ግጻዌ was merged in (the PDF
      // tables left three blank). Landing here means the data or a Bible fetch
      // broke — check gitsawe/parse.mjs output and the site's /bible files.
      return new Response(JSON.stringify({ sent: 0, reason: "no gospel for this day" }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }

    const username = await botUsername(token);
    const botLink = username ? `https://t.me/${username}` : "";

    // The other Qidase readings as a compact footer — references only, so the
    // Gospel stays the message.
    const refs = g.others.map((r) => `${SLOT_LABELS[r.slot] ?? r.slot}: ${r.label}`).join("\n");
    const parts = chunk(numbered(g.gospel.verses));

    const header =
      `📖 <b>${esc(g.gospel.label)}</b>\n<i>${esc(dayLine(g))}</i>\n\n`;
    const anaphora = g.anaphoraName ?? (g.anaphora != null ? `አናፎራ ${g.anaphora}` : null);
    const footer =
      (refs ? `\n\n<b>የዕለቱ ንባባት</b>\n${esc(refs)}` : "") +
      (anaphora ? `\n<i>ቅዳሴ · ${esc(anaphora)}</i>` : "") +
      (botLink ? `\n\n<a href="${botLink}">የዕለቱ ወንጌል</a>` : "");

    // Telegram rejects reply markup over a few KB, and Amharic percent-encodes
    // at ~9 bytes per character — so cap the ENCODED share text, not its
    // character count (a full chapter once produced a 12.8KB URL and every
    // send failed with "reply markup is too long").
    let shareText = `📖 ${g.gospel.label}\n\n${g.gospel.text}`;
    let encoded = encodeURIComponent(shareText);
    if (encoded.length > 3000) {
      shareText = shareText.slice(0, Math.floor((shareText.length * 3000) / encoded.length) - 1) + "…";
      encoded = encodeURIComponent(shareText);
    }
    const shareUrl =
      `https://t.me/share/url?url=${encodeURIComponent(botLink || "https://t.me")}` +
      `&text=${encoded}`;
    const markup = username
      ? { inline_keyboard: [[{ text: "📤 አጋራ", url: shareUrl }]] }
      : undefined;

    // A test send targets one chat; the cron sends to everyone active.
    const only = body.chat_id ? Number(body.chat_id) : null;
    const { data: subs } = only
      ? { data: [{ chat_id: only }] }
      : await supabase
          .from("gitsawe_subscribers").select("chat_id").eq("active", true);

    let sent = 0, dropped = 0;
    for (const s of subs ?? []) {
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const first = i === 0;
        const last = i === parts.length - 1;
        const text = (first ? header : "") + parts[i] + (last ? footer : "");
        const r = await send(token, s.chat_id, text, last ? markup : undefined);
        if (!r.ok) {
          ok = false;
          const j = await r.json().catch(() => ({}));
          // 403 = the user blocked the bot; stop sending to them.
          if (j?.error_code === 403) {
            await supabase.from("gitsawe_subscribers")
              .update({ active: false }).eq("chat_id", s.chat_id);
            dropped++;
          }
          break;
        }
      }
      if (ok) sent++;
      // Stay under the ~30 messages/second ceiling on the bot as a whole.
      await sleep(40);
    }

    return new Response(JSON.stringify({
      ref: g.gospel.label, feast: g.feast, parts: parts.length, sent, dropped,
      ...(only ? { test_target: only } : {}),
    }), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(`error: ${e}`, { status: 200 });
  }
});
