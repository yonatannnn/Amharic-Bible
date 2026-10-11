// Telegram bot webhook: subscribes/unsubscribes users who message the bot,
// answers /today with the verse the daily broadcast last sent, and handles the
// "Read full chapter" / page / "Show verse only" buttons by editing the message.
//
// Deploy:  supabase functions deploy telegram-webhook --no-verify-jwt
// Secrets: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET
// Then register the webhook (one curl — see the deploy notes).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { tryRef } from "../_shared/auth.ts";
import { bookTitle, chapterView, fetchBook, parseCallback, verseView } from "../_shared/chapter.ts";

// deno-lint-ignore no-explicit-any
async function telegram(token: string, method: string, body: any) {
  await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// A button tap: swap the tapped message between the verse and its chapter.
// deno-lint-ignore no-explicit-any
async function onButton(token: string, query: any) {
  const parsed = parseCallback(query.data ?? "");
  const message = query.message;
  // Always answer, or the button keeps spinning on the user's screen.
  if (!parsed || !message) {
    await telegram(token, "answerCallbackQuery", { callback_query_id: query.id });
    return;
  }
  const { kind, ref, page } = parsed;
  const [b, botUser] = await Promise.all([fetchBook(ref.book), getBotUsername(token)]);
  const text = b?.chapters?.[ref.chapter - 1]?.verses?.[ref.verse - 1];
  const view = !b || !text ? null : kind === "c"
    ? chapterView(ref, b, botUser, page)
    : verseView(ref, `${bookTitle(b, ref.book)} ${ref.chapter}:${ref.verse}`, text, botUser);
  await telegram(token, "answerCallbackQuery", {
    callback_query_id: query.id,
    ...(view ? {} : { text: "Couldn't load the chapter — try again in a moment 🙏" }),
  });
  if (!view) return;
  // Tapping the current page number re-sends identical text; Telegram rejects
  // that as "message is not modified", which is harmless.
  await telegram(token, "editMessageText", {
    chat_id: message.chat.id,
    message_id: message.message_id,
    text: view.text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: view.reply_markup,
  });
}

// deno-lint-ignore no-explicit-any
async function reply(token: string, chatId: number, text: string, replyMarkup?: any) {
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: replyMarkup,
    }),
  });
}

async function getBotUsername(token: string): Promise<string> {
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    const j = await r.json();
    return j?.result?.username ?? "";
  } catch (_) {
    return "";
  }
}

Deno.serve(async (req) => {
  // Telegram sends this header when you register the webhook with a secret.
  const secret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");
  if (secret && req.headers.get("x-telegram-bot-api-secret-token") !== secret) {
    return new Response("unauthorized", { status: 401 });
  }
  try {
    const update = await req.json();
    if (update.callback_query) {
      await onButton(Deno.env.get("TELEGRAM_BOT_TOKEN")!, update.callback_query);
      return new Response("ok");
    }
    const msg = update.message ?? update.channel_post;
    if (!msg?.chat) return new Response("ok");

    const chat = msg.chat;
    // "/today@SomeBot" (group chats) → "/today"
    const text = (msg.text ?? "").trim().toLowerCase().replace(/^(\/\w+)@\w+/, "$1");
    const token = Deno.env.get("TELEGRAM_BOT_TOKEN")!;
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    if (text === "/today") {
      // Resend the verse the daily broadcast last sent (logged by telegram-verse).
      const { data: last } = await supabase
        .from("verse_history").select("book, chapter, verse")
        .eq("channel", "telegram").order("used_at", { ascending: false })
        .limit(1).maybeSingle();
      const v = last ? await tryRef(last.book, last.chapter, last.verse) : null;
      if (!v) {
        await reply(token, chat.id, "Today's verse isn't out yet — check back soon 🙏");
        return new Response("ok");
      }
      const view = verseView(last!, v.ref, v.text, await getBotUsername(token));
      await reply(token, chat.id, view.text, view.reply_markup);
    } else if (text === "/stop" || text === "/unsubscribe") {
      await supabase.from("telegram_subscribers").update({ active: false }).eq("chat_id", chat.id);
      await reply(token, chat.id, "Unsubscribed 🙏 Send /start anytime to get the verses again.");
    } else {
      await supabase.from("telegram_subscribers").upsert({
        chat_id: chat.id,
        username: chat.username ?? null,
        first_name: chat.first_name ?? null,
        active: true,
      });

      const botUser = await getBotUsername(token);
      const botLink = botUser ? `https://t.me/${botUser}` : "";
      const footer = botLink ? `\n\n<a href="${botLink}">የዕለቱ ቃል</a>` : "";
      const shareUrl =
        `https://t.me/share/url?url=${encodeURIComponent(botLink || "https://t.me")}` +
        `&text=${encodeURIComponent("📖 Get the verse of the day in Amharic, every morning.")}`;
      const replyMarkup = botUser
        ? { inline_keyboard: [[{ text: "📤 Share this bot", url: shareUrl }]] }
        : undefined;

      await reply(token, chat.id,
        "✝️ <b>Welcome to Amharic Verses</b>\nYou'll receive the verse of the day here, refreshed through the day.\n\nSend /today for today's verse, /stop to unsubscribe." + footer,
        replyMarkup);
    }
    return new Response("ok");
  } catch (_) {
    return new Response("ok"); // never 500 back to Telegram
  }
});
