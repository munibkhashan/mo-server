import { createHash } from "node:crypto";

const base = () => `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;

export function webhookSecret() {
  return createHash("sha256").update(process.env.TELEGRAM_BOT_TOKEN || "").digest("hex").slice(0, 32);
}

export async function send(chatId, text, extra = {}) {
  const r = await fetch(`${base()}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true, ...extra }),
  });
  if (!r.ok) throw new Error(`telegram send ${r.status}: ${await r.text()}`);
  return r.json();
}

// صورة من رابط عام (مثل /cards/xxx.jpg على نفس الخادم) مع كابشن قصير.
export async function sendPhoto(chatId, photo, caption = "", extra = {}) {
  const r = await fetch(`${base()}/sendPhoto`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, photo, caption: String(caption || "").slice(0, 1024), ...extra }),
  });
  if (!r.ok) throw new Error(`telegram photo ${r.status}: ${await r.text()}`);
  return r.json();
}

export async function tg(method, body) {
  const r = await fetch(`${base()}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json().catch(() => ({}));
}

export const COMMANDS = [
  { command: "status", description: "شو بعمل هلأ" },
  { command: "today", description: "خطة اليوم" },
  { command: "log", description: "آخر اللي عملته" },
  { command: "news", description: "أخبار نادي المستنية موافقتك" },
];

export const URL_RE = /https?:\/\/[^\s<>"']+/gi;

export function classifyLink(url) {
  if (/instagram\.com\/(?:[\w.]+\/)?(?:share\/)?(?:reels?|p|tv)\//i.test(url)) return "instagram";
  if (/tiktok\.com\//i.test(url)) return "tiktok";
  if (/(?:youtube\.com\/(?:shorts\/|watch\?v=)|youtu\.be\/)/i.test(url)) return "youtube";
  if (/facebook\.com\/(?:reel|watch|share\/[rv])|fb\.watch\//i.test(url)) return "facebook";
  return "link";
}
