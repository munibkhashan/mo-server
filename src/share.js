// لما منيب يبعت محتوى (رابط من أي تطبيق، ملف، صورة، أو رسالة محوّلة): بنسأله شو بده منه، وبعدين بنقرأه وبننفّذ.
// الترتيب: offer (أزرار) -> press (ضغطة) -> job_ بالدور -> runShareJob (من المهمة الدورية).
import { patch, upsert, newId, shareNew, sharePatch, shareGet, shareFiles } from "./store.js";
import { send, tg, URL_RE } from "./telegram.js";
import { wakeMo } from "./fire.js";
import { capture, platform, platformName } from "./reel/capture.js";
import { projects, projectOf, howShare } from "./inbox.js";
import { generate } from "./reel/gemini.js";
import { infoPrompt, fullPrompt, moRequest, fence } from "./reel/tasks.js";
import { splitText, trimBytes, explain, CHOICES } from "./reel/index.js";

export const ACTIONS = {
  copy: "📋 انسخ المحتوى كما هو",
  same: "♻️ اعملو بنفس الفكرة",
  info: "🔎 استخرج منو المعلومات",
  learn: "🧠 فكرة بتعلم منها mo",
  full: "📊 تحليل كامل",
};
const MAIN = ["copy", "same", "info", "learn"];
// خيارات زيادة بتطلع بعد التحليل الكامل.
const MORE = { post: `💼 ${CHOICES.post.label}`, reel: `🎬 ${CHOICES.reel.label}`, carousel: `🖼️ ${CHOICES.carousel.label}`, save: "📥 احفظه بنوشن" };
const nameOf = (act) => ACTIONS[act] || MORE[act];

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
function moreKeyboard(id) {
  const b = (k, text) => ({ text, callback_data: `sh:${k}:${id}` });
  return { inline_keyboard: [[b("post", MORE.post), b("reel", MORE.reel)], [b("carousel", MORE.carousel), b("save", MORE.save)], [b("skip", "✔️ خلص")]] };
}
const label = (text) => ({ inline_keyboard: [[{ text, callback_data: "sh:noop:0" }]] });

// ---------- شو وصل؟ ----------

// قسم المحتوى بشاشة «الوارد»: video أو post أو file. بيتأكد بعد القراءة.
function guessCat({ url, file }) {
  if (file) return /^video/.test(file.mimeType) ? "video" : "file";
  if (!url) return "post";
  const p = platform(url);
  if (p === "youtube" || p === "tiktok") return "video";
  if (p === "instagram") return /\/(?:reels?|tv)\//i.test(url) ? "video" : "post";
  if (p === "facebook") return /\/(?:reel|watch|videos)\b|share\/[rv]\/|fb\.watch/i.test(url) ? "video" : "post";
  return "post";
}
const catOf = (c, s) => c.type === "video" ? "video" : (c.type === "images" || c.type === "file") && !s.url ? "file" : "post";
const line1 = (t) => String(t || "").split("\n").map((x) => x.replace(/^[•\-\s\u200e\u200f]+/, "").trim()).find((x) => x.length > 3) || "";
function titleOf(c) {
  const t = c.title || line1(c.meta && c.meta.caption) || line1(String(c.copy || "").replace(/^(?:🎙️ الكلام|🔤 .*|🖼️ .*|📝 .*)$/gm, ""));
  return t.length > 90 ? t.slice(0, 88).trimEnd() + "…" : t;
}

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
  const about = async (note, kind) => ({ cat: guessCat(kind), title: note.slice(0, 90), project_id: note ? projectOf(note, await projects()) : null });

  const file = fileOf(msg);
  if (file) {
    // ألبوم: تلجرام بيبعت كل صورة برسالة، وبنسأل مرة وحدة.
    const id = msg.media_group_id ? `g${msg.media_group_id}` : newId("s").slice(2);
    if (msg.media_group_id) await shareNew(`${id}:${String(msg.message_id).padStart(12, "0")}`, file);
    const first = await shareNew(id, { ...base, ...(msg.media_group_id ? { album: true } : { files: [file] }), note: text, ...(await about(text, { file })) });
    const what = msg.media_group_id ? "الألبوم 👌 شو بدك أعمل فيه؟" : /^image/.test(file.mimeType) ? "الصورة 👌 شو بدك أعمل فيها؟" : /^video/.test(file.mimeType) ? "الفيديو 👌 شو بدك أعمل فيه؟" : "الملف 👌 شو بدك أعمل فيه؟";
    if (first) await send(chatId, `وصل ${what}`.replace("وصل الصورة", "وصلت الصورة"), { ...reply, reply_markup: shareKeyboard(id) });
    return true;
  }

  const urls = linksOf(msg);
  let note = text; for (const u of urls) note = note.replace(u, " "); note = note.replace(/\s+/g, " ").trim();
  const pasted = msg.reply_to_message && /^(?:ما قدرت (?:أقرأ|أجيب)|جرّبت أقرأه)/.test(msg.reply_to_message.text || "");

  if ((forwarded(msg) && text && (!urls.length || note.length >= 200)) || (pasted && !urls.length && text)) {
    const id = newId("s").slice(2);
    await shareNew(id, { ...base, text, ...(await about(text, {})) });
    await send(chatId, "وصل النص 👌 شو بدك أعمل فيه؟", { ...reply, reply_markup: shareKeyboard(id) });
    return true;
  }
  if (!urls.length || (!forwarded(msg) && REQUEST.test(text))) return false;

  for (const url of urls.slice(0, 3)) {
    const id = newId("s").slice(2);
    const ask = !forwarded(msg) && note.length >= 6;
    await shareNew(id, { ...base, url, note, ask, original: ask ? text.slice(0, 4000) : undefined, ...(await about(note, { url })) });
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
  if (act === "skip") { if (!(s.done || []).length) await sharePatch(id, { skipped: true }); await answer("تمام"); await mark({ inline_keyboard: [] }); return null; }
  if (act === "ask" && s.original) { await sharePatch(id, { skipped: true }); await answer("تمام"); await mark(label("💬 بنفّذه كطلب")); return s.original; }
  if (!nameOf(act)) { await answer(); return null; }
  await answer(nameOf(act));
  await mark(label(`⏳ ${nameOf(act)}`));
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
    if (!nameOf(j.action)) return;
    if (!s.content) {
      const files = s.album ? await shareFiles(j.share) : s.files;
      s.content = await capture({ ...s, files });
      await sharePatch(j.share, { content: s.content, cat: catOf(s.content, s), title: titleOf(s.content) || s.title || "", error: null });
    }
    const c = s.content, link = (c.meta && c.meta.url) || s.url || "";
    const done = [...new Set([...(s.done || []), j.action])];
    const next = { reply_markup: shareKeyboard(j.share, { done }) };
    const save = (extra) => sharePatch(j.share, { done, error: null, skipped: null, ...extra });
    let out = "";

    if (j.action === "copy") {
      out = [c.copy, c.cut ? "[المحتوى أطول من اللي بقدر أنسخه مرة وحدة، وهون وقفت]" : "", c.note ? `ℹ️ ${c.note}` : "", link ? `الرابط: ${link}` : ""].filter(Boolean).join("\n\n");
      await save({ results: { copy: { at: Date.now() } } }); // النص نفسه محفوظ بـ content.copy
      if (out.length > 11000 && !j.quiet) await sendTextFile(j.chatId, out, { ...reply, ...next });
      else await sendParts(say, out, reply, next);
    } else if (j.action === "info" || j.action === "full") {
      const text = (await generate([{ text: (j.action === "info" ? infoPrompt : fullPrompt)(c) }])).text;
      await save({ results: { [j.action]: { at: Date.now(), text } } });
      out = [text, c.note ? `ℹ️ ${c.note}` : "", link ? `الرابط: ${link}` : ""].filter(Boolean).join("\n\n");
      await sendParts(say, out, reply, j.action === "full" ? { reply_markup: moreKeyboard(j.share) } : next);
    } else {
      out = moRequest(j.action, c, j.share, s.url ? s.note : "") + fence(trimBytes(c.text, 12000));
      if (!j.quiet) {
        await patch([
          { operation: "upsert", key: newId("in"), value: { type: "msg", text: out, ts: Date.now(), chatId: j.chatId, how: howShare(j.share, j.action) } },
          { operation: "upsert", key: "wake", value: { ts: Date.now(), count: 1 } },
        ]);
        await save({ waits: { [j.action]: Date.now() } });
        const w = await wakeMo(`منيب اختار: ${nameOf(j.action)}`);
        await say(`قرأته ✅ ${j.action === "learn" ? "mo بيتعلم منه" : j.action === "save" ? "mo بيحفظه" : "mo بيكتبه بصوتك"} ${w.ok ? "هلأ وبيرجعلك خلال دقايق." : "أول ما يصحى، وبيرجعلك."}`, { ...reply, ...next });
      }
    }
    if (j.quiet) await sharePatch(j.share, { result: out.slice(0, 20000) });
    await finishMark(`✅ ${nameOf(j.action)}`);
  } catch (e) {
    console.error("share", j.action, e.code || "", e.message);
    await sharePatch(j.share, { error: explain(e).slice(0, 900) }).catch(() => {});
    if (j.quiet) return;
    await finishMark("⚠️ ما زبطت");
    await say(explain(e), { ...reply, reply_markup: shareKeyboard(j.share, { done: s.done || [] }) });
  }
}

// علقت مرتين: بنحكي بصراحة وبنرجّع الأزرار.
export async function shareStuck(j) {
  const s = await shareGet(j.share);
  if (!s) return;
  const text = "جرّبت أقرأه مرتين وعلّق معي. إذا هو مقال، انسخ النص وابعته كرد (Reply) على هالرسالة، أو صوّر الشاشة وابعتلي الصورة.";
  await sharePatch(j.share, { error: text });
  if (j.quiet) return;
  await send(j.chatId, text, { ...(s.replyTo ? { reply_parameters: { message_id: s.replyTo, allow_sending_without_reply: true } } : {}), reply_markup: shareKeyboard(j.share, { done: s.done || [] }) });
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
