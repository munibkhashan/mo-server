// أخبار كلود لمجتمع نادي: الموافقة من تلجرام.
// مهمة «mo · أخبار كلود لنادي» بتكتب لكل خبر:
//   news_<id> = {id, title, card, post, postTitle, source, sourceUrl, status: "pending", ts}
//   out_<وقت> = {news: "<id>"}
// الخادم بيبعت البطاقة والنص مع أزرار. الضغطة بتغيّر status:
//   approved (انشر) · edit_wait (عدّل، بستنى ردك) · edit (وصل التعديل) · rejected (تجاهل)
// مهمة «mo · نشر نادي» بتنشر approved وبتعدّل edit وبتكتب published.
import { readAll, upsert } from "./store.js";
import { send, sendPhoto, tg } from "./telegram.js";

const KB = (id) => ({ inline_keyboard: [[
  { text: "✅ انشر على نادي", callback_data: `nw:ok:${id}` },
  { text: "✏️ عدّل", callback_data: `nw:edit:${id}` },
  { text: "🗑️ تجاهل", callback_data: `nw:no:${id}` },
]] });
const DONE = (label) => ({ inline_keyboard: [[{ text: label, callback_data: "nw:noop:0" }]] });

export async function deliverNews(v, chatId, all) {
  const id = String(v.news || "");
  const n = id ? all[`news_${id}`] : null;
  if (!n) {
    if (v.photo) await sendPhoto(chatId, v.photo, v.caption || v.text || "");
    return;
  }
  const msgs = [];
  const head = `📰 ${n.title || ""}${n.source ? `\nالمصدر: ${n.source}` : ""}${n.sourceUrl ? `\n${n.sourceUrl}` : ""}${n.version > 1 ? `\n(النسخة ${n.version} بعد تعديلك)` : ""}`;
  if (n.card) {
    const r = await sendPhoto(chatId, n.card, head);
    if (r && r.result) msgs.push(r.result.message_id);
  }
  const body = `${n.card ? "" : head + "\n\n"}منشور نادي${n.postTitle ? `: ${n.postTitle}` : ""}\n\n${n.post || ""}\n\n↩️ للتعديل: رد على هالرسالة بالتعديل اللي بدك إياه.`;
  const r2 = await send(chatId, body.slice(0, 4000), { reply_markup: KB(id) });
  if (r2 && r2.result) msgs.push(r2.result.message_id);
  await upsert(`news_${id}`, { ...n, msgs: [...(n.msgs || []), ...msgs], sentAt: Date.now() });
}

export async function handleNews(cq) {
  const [, act, id] = String(cq.data || "").split(":");
  const m = cq.message;
  const all = await readAll();
  const n = all[`news_${id}`];
  if (act === "noop" || !m || !all.owner || all.owner.chatId !== m.chat.id || !n) {
    await tg("answerCallbackQuery", { callback_query_id: cq.id, text: n && n.status === "published" ? "انتشر خلص" : "" });
    return;
  }
  if (n.status === "published") {
    await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "هاد الخبر انتشر خلص" });
    return;
  }
  const at = Date.now();
  if (act === "ok") {
    await upsert(`news_${id}`, { ...n, status: "approved", approvedAt: at });
    await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "تمام، بنشره" });
    await tg("editMessageReplyMarkup", { chat_id: m.chat.id, message_id: m.message_id, reply_markup: DONE("✅ موافَق · بينشر الساعة 6:43 المسا") });
  } else if (act === "edit") {
    await upsert(`news_${id}`, { ...n, status: "edit_wait" });
    await tg("answerCallbackQuery", { callback_query_id: cq.id });
    await send(m.chat.id, "✏️ اكتب التعديل كرد (Reply) على رسالة الخبر، وأنا بعدّل البطاقة والنص وببعتلك النسخة الجديدة.", { reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true } });
  } else if (act === "no") {
    await upsert(`news_${id}`, { ...n, status: "rejected", rejectedAt: at });
    await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "تجاهلته" });
    await tg("editMessageReplyMarkup", { chat_id: m.chat.id, message_id: m.message_id, reply_markup: DONE("🗑️ تجاهلته") });
  } else {
    await tg("answerCallbackQuery", { callback_query_id: cq.id });
  }
}

// رد منيب على رسالة خبر = تعديل. بيرجع true إذا الرد كان على خبر.
export async function newsReply(all, msg, text) {
  const rid = msg.reply_to_message && msg.reply_to_message.message_id;
  if (!rid) return false;
  const key = Object.keys(all).find((k) => k.startsWith("news_") && Array.isArray(all[k].msgs) && all[k].msgs.includes(rid));
  if (!key) return false;
  const n = all[key];
  if (n.status === "published") { await send(msg.chat.id, "هاد الخبر انتشر خلص على نادي. عدّله من هناك مباشرة."); return true; }
  const notes = [...(n.notes || []), { text: text.slice(0, 2000), ts: Date.now() }];
  await upsert(key, { ...n, status: "edit", notes });
  await send(msg.chat.id, "سجّلت التعديل ✍️ بعدّل البطاقة والنص المسا وبرجعلك بنسخة جديدة.", { reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true } });
  return true;
}

export function newsList(all) {
  const items = Object.keys(all).filter((k) => k.startsWith("news_")).map((k) => all[k]).filter((n) => n && n.status !== "published" && n.status !== "rejected");
  if (!items.length) return "📰 ما في أخبار مستنية إشي منك.";
  const L = { pending: "بستنى موافقتك", approved: "موافَق، بينشر", edit_wait: "بستنى تعديلك", edit: "عم بعدّله" };
  return "📰 أخبار نادي:\n" + items.sort((a, b) => String(a.id).localeCompare(String(b.id))).map((n) => `• ${n.title} · ${L[n.status] || n.status}`).join("\n");
}
