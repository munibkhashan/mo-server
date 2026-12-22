// لما منيب يبعت محتوى (رابط من أي تطبيق، ملف، صورة، أو رسالة محوّلة): بنسأله شو بده منه، وبعدين بنقرأه وبننفّذ.
// الترتيب: offer (أزرار) -> press (ضغطة) -> job_ بالدور -> runShareJob (من المهمة الدورية).
import { patch, upsert, newId, shareNew, sharePut, shareGet, shareFiles } from "./store.js";
import { send, tg, URL_RE } from "./telegram.js";
import { wakeMo } from "./fire.js";
import { capture, platformName } from "./reel/capture.js";
import { generate } from "./reel/gemini.js";
import { infoPrompt, fullPrompt, moRequest, fence } from "./reel/tasks.js";
import { splitText, trimBytes, explain, choiceKeyboard } from "./reel/index.js";

export const ACTIONS = {
  copy: "📋 انسخ المحتوى كما هو",
  same: "♻️ اعملو بنفس الفكرة",
  info: "🔎 استخرج منو المعلومات",
  learn: "🧠 فكرة بتعلم منها mo",
  full: "📊 تحليل كامل",
};
const MAIN = ["copy", "same", "info", "learn"];

export function shareKeyboard(id, { done = [], ask = false } = {}) {
  const left = (k) => !done.includes(k);
  const b = (k, text) => ({ text, callback_data: `sh:${k}:${id}` });
  const rows = MAIN.filter(left).map((k) => [b(k, ACTIONS[k])]);
  if (ask) rows.push([b("ask", "💬 هاد طلب، نفّذ اللي كتبته")]);
  const last = [];
  if (left("full")) last.push(b("full", ACTIONS.full));
  last.push(b("skip", done.length ? "✔️ خلص" : "🗑️ تجاهل"));
  rows.push(last);
  return { inline_keyboard: rows };
}
const label = (text) => ({ inline_keyboard: [[{ text, callback_data: "sh:noop:0" }]] });

// ---------- شو وصل؟ ----------

// كلام بيبدأ هيك هو طلب من mo حتى لو جواه رابط.
const REQUEST = /^(?:يا\s*mo\s*)?(?:ضيف|أضف|اضف|ذك[ّ]?رني|سج[ّ]?ل|مهمة|احفظ|رد على|ابعت|جه[ّ]?ز)(?=[\s:،]|$)/i;

export function linksOf(msg) {
  const text = msg.text || msg.caption || "";
  const hidden = [...(msg.entities || []), ...(msg.caption_entities || [])].filter((e) => e.type === "text_link").map((e) => e.url);
  const all = [...(text.match(URL_RE) || []), ...hidden].map((u) => u.replace(/[)\]}.,،؛!?؟»]+$/, "")).filter((u) => /^https?:\/\//i.test(u));
  return [...new Set(all)];
}

export function fileOf(msg) {
  const ph = Array.isArray(msg.photo) && msg.photo.length ? msg.photo[msg.photo.length - 1] : null;
  if (ph) return { fileId: ph.file_id, fileSize: ph.file_size || 0, mimeType: "image/jpeg" };
  const f = msg.video || msg.video_note || msg.animation || msg.audio || (forwarded(msg) ? msg.voice : null);
  if (f) return { fileId: f.file_id, fileSize: f.file_size || 0, mimeType: f.mime_type || (msg.audio ? "audio/mpeg" : msg.voice ? "audio/ogg" : "video/mp4") };
  const d = msg.document;
  if (d && /^(?:video|image|audio)\/|^application\/pdf$|^text\/(?:plain|markdown)$/.test(d.mime_type || "")) return { fileId: d.file_id, fileSize: d.file_size || 0, mimeType: d.mime_type };
  return null;
}
const forwarded = (msg) => !!(msg.forward_origin || msg.forward_date);

// بيرجع true إذا الرسالة محتوى وانعرضت الخيارات.
export async function offer(msg) {
  const chatId = msg.chat.id;
  const text = (msg.text || msg.caption || "").trim();
  const base = { chatId, replyTo: msg.message_id, done: [], ts: Date.now() };
  const reply = { reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true } };

  const file = fileOf(msg);
  if (file) {
    // ألبوم: تلجرام بيبعت كل صورة برسالة، وبنسأل مرة وحدة.
    const id = msg.media_group_id ? `g${msg.media_group_id}` : newId("s").slice(2);
    if (msg.media_group_id) await shareNew(`${id}:${String(msg.message_id).padStart(12, "0")}`, file);
    const first = await shareNew(id, { ...base, ...(msg.media_group_id ? { album: true } : { files: [file] }), note: text });
    const what = msg.media_group_id ? "الألبوم 👌 شو بدك أعمل فيه؟" : /^image/.test(file.mimeType) ? "الصورة 👌 شو بدك أعمل فيها؟" : /^video/.test(file.mimeType) ? "الفيديو 👌 شو بدك أعمل فيه؟" : "الملف 👌 شو بدك أعمل فيه؟";
    if (first) await send(chatId, `وصل ${what}`.replace("وصل الصورة", "وصلت الصورة"), { ...reply, reply_markup: shareKeyboard(id) });
    return true;
  }

  const urls = linksOf(msg);
  let note = text; for (const u of urls) note = note.replace(u, " "); note = note.replace(/\s+/g, " ").trim();
  const pasted = msg.reply_to_message && /^(?:ما قدرت (?:أقرأ|أجيب)|جرّبت أقرأه)/.test(msg.reply_to_message.text || "");

  if ((forwarded(msg) && text && (!urls.length || note.length >= 200)) || (pasted && !urls.length && text)) {
    const id = newId("s").slice(2);
    await shareNew(id, { ...base, text });
    await send(chatId, "وصل النص 👌 شو بدك أعمل فيه؟", { ...reply, reply_markup: shareKeyboard(id) });
    return true;
  }
  if (!urls.length || (!forwarded(msg) && REQUEST.test(text))) return false;

  for (const url of urls.slice(0, 3)) {
    const id = newId("s").slice(2);
    const ask = !forwarded(msg) && note.length >= 6;
    await shareNew(id, { ...base, url, note, ask, original: ask ? text.slice(0, 4000) : undefined });
    await send(chatId, `وصل من ${platformName(url)} 👌 شو بدك أعمل فيه؟${urls.length > 1 ? `\n${url}` : ""}`, { ...reply, reply_markup: shareKeyboard(id, { ask }) });
  }
  if (urls.length > 3) await send(chatId, `أخدت أول 3 روابط من ${urls.length}. ابعت الباقي برسالة ثانية.`);
  return true;
}

// ---------- الضغطة ----------

// بيرجع نص الرسالة الأصلية إذا منيب قال إنها طلب عادي لـ mo.
export async function press(cq, owner) {
  const [, act, id] = String(cq.data || "").split(":");
  const m = cq.message;
  const answer = (text) => tg("answerCallbackQuery", { callback_query_id: cq.id, ...(text ? { text } : {}) });
  const mark = (reply_markup) => tg("editMessageReplyMarkup", { chat_id: m.chat.id, message_id: m.message_id, reply_markup });
  if (!m || !m.chat || !owner || owner.chatId !== m.chat.id || act === "noop") { await answer(); return null; }
  const s = await shareGet(id);
  if (!s) { await answer("هاد قديم وانحذف. ابعته كمان مرة."); await mark({ inline_keyboard: [] }); return null; }
  if (act === "skip") { await answer("تمام"); await mark({ inline_keyboard: [] }); return null; }
  if (act === "ask" && s.original) { await answer("تمام"); await mark(label("💬 بنفّذه كطلب")); return s.original; }
  if (!ACTIONS[act]) { await answer(); return null; }
  await answer(ACTIONS[act]);
  await mark(label(`⏳ ${ACTIONS[act]}`));
  await upsert(newId("job"), { share: id, action: act, chatId: m.chat.id, msgId: m.message_id, ts: Date.now() });
  return null;
}

// ---------- التنفيذ ----------

export async function runShareJob(j) {
  const s = await shareGet(j.share);
  if (!s) return;
  // quiet: تجربة من جوا، النتيجة بتنكتب بالجدول وما بينبعت إشي.
  const say = (text, extra = {}) => (j.quiet ? null : send(j.chatId, text, extra));
  const reply = s.replyTo ? { reply_parameters: { message_id: s.replyTo, allow_sending_without_reply: true } } : {};
  const finishMark = (text) => (j.quiet || !j.msgId ? null : tg("editMessageReplyMarkup", { chat_id: j.chatId, message_id: j.msgId, reply_markup: label(text) }));
  try {
    if (!s.content) {
      const files = s.album ? await shareFiles(j.share) : s.files;
      s.content = await capture({ ...s, files });
      await sharePut(j.share, s);
    }
    const c = s.content, link = (c.meta && c.meta.url) || s.url || "";
    const done = [...new Set([...(s.done || []), j.action])];
    const next = { reply_markup: shareKeyboard(j.share, { done }) };
    let out = "";

    if (j.action === "copy") {
      out = [c.copy, c.cut ? "[المحتوى أطول من اللي بقدر أنسخه مرة وحدة، وهون وقفت]" : "", c.note ? `ℹ️ ${c.note}` : "", link ? `الرابط: ${link}` : ""].filter(Boolean).join("\n\n");
      if (out.length > 11000 && !j.quiet) await sendTextFile(j.chatId, out, { ...reply, ...next });
      else await sendParts(say, out, reply, next);
    } else if (j.action === "info" || j.action === "full") {
      out = (await generate([{ text: (j.action === "info" ? infoPrompt : fullPrompt)(c) }])).text;
      if (c.note) out += `\n\nℹ️ ${c.note}`;
      if (link) out += `\n\nالرابط: ${link}`;
      // بعد التحليل الكامل بتضل أزرار التحليل القديمة (فكرة منشور، ريل، كاروسيل، حفظ بنوشن).
      await sendParts(say, out, reply, j.action === "full" ? { reply_markup: choiceKeyboard() } : next);
    } else {
      out = moRequest(j.action, c, j.share, s.url ? s.note : "") + fence(trimBytes(c.text, 12000));
      if (!j.quiet) {
        await patch([
          { operation: "upsert", key: newId("in"), value: { type: "msg", text: out, ts: Date.now(), chatId: j.chatId } },
          { operation: "upsert", key: "wake", value: { ts: Date.now(), count: 1 } },
        ]);
        const w = await wakeMo(`منيب اختار: ${ACTIONS[j.action]}`);
        await say(`قرأته ✅ ${j.action === "same" ? "mo بيكتبه بصوتك" : "mo بيتعلم منه"} ${w.ok ? "هلأ وبيرجعلك خلال دقايق." : "أول ما يصحى، وبيرجعلك."}`, { ...reply, ...next });
      }
    }
    await sharePut(j.share, { ...s, done, ...(j.quiet ? { result: out.slice(0, 20000) } : {}) });
    await finishMark(`✅ ${ACTIONS[j.action]}`);
  } catch (e) {
    console.error("share", j.action, e.code || "", e.message);
    if (j.quiet) { await sharePut(j.share, { ...s, error: `${e.code || ""} ${e.message}`.slice(0, 900) }); return; }
    await finishMark("⚠️ ما زبطت");
    await say(explain(e), { ...reply, reply_markup: shareKeyboard(j.share, { done: s.done || [] }) });
  }
}

// علقت مرتين: بنحكي بصراحة وبنرجّع الأزرار.
export async function shareStuck(j) {
  const s = await shareGet(j.share);
  if (!s) return;
  if (j.quiet) return sharePut(j.share, { ...s, error: "STUCK" });
  await send(j.chatId, "جرّبت أقرأه مرتين وعلّق معي. إذا هو مقال، انسخ النص وابعته كرد (Reply) على هالرسالة، أو صوّر الشاشة وابعتلي الصورة.", { ...(s.replyTo ? { reply_parameters: { message_id: s.replyTo, allow_sending_without_reply: true } } : {}), reply_markup: shareKeyboard(j.share, { done: s.done || [] }) });
}

async function sendParts(say, text, first, last) {
  const parts = splitText(text);
  for (let i = 0; i < parts.length; i++) await say(parts[i], { ...(i === 0 ? first : {}), ...(i === parts.length - 1 ? last : {}) });
}
async function sendTextFile(chatId, text, extra) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", "النص طويل، فحطيته بملف 📄");
  for (const k of Object.keys(extra)) form.append(k, JSON.stringify(extra[k]));
  form.append("document", new Blob(["\ufeff" + text], { type: "text/plain" }), "content.txt");
  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendDocument`, { method: "POST", body: form });
  if (!r.ok) throw new Error(`telegram file ${r.status}`);
}
