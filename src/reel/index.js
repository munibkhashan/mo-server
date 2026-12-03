import { Buffer } from "node:buffer";
// تحليل الريلز: جلب الفيديو -> مشاهدة (Gemini) -> تحليل (Claude إن وُجد) -> نص جاهز للإرسال.

import { fetchReel, downloadVideo } from "./apify.js";
import { uploadVideo, deleteFile, watch } from "./gemini.js";
import { hasClaude, analyze } from "./claude.js";
import { OBSERVE, analysisSystem, analysisUser, singlePass } from "./prompts.js";
import { fetchPost, analyzeImages } from "./images.js";

const INSTAGRAM = /^https?:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(?:share\/)?(?:reels?|p|tv)\/[\w-]+/i;
const YOUTUBE = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:shorts\/|watch\?v=)|youtu\.be\/)[\w-]+/i;
const MAX_BOT_DOWNLOAD = 20 * 1024 * 1024; // حد تنزيل البوتات من تلجرام
const CHUNK = 3900; // حد رسالة تلجرام 4096 حرف

// التحليل يشتغل فقط إذا مفتاح نموذج الفيديو موجود؛ بدونه البوت يتصرف كما كان.
export function reelEnabled() {
  return !!process.env.GEMINI_API_KEY;
}

export function jobFromUrl(url) {
  const ig = url.match(INSTAGRAM);
  if (ig) return { kind: "instagram", url: ig[0] + "/" };
  const yt = url.match(YOUTUBE);
  if (yt) return { kind: "youtube", url: yt[0] };
  return null; // روابط أخرى (تيك توك مثلاً) تبقى على المسار القديم فقط
}

export function jobFromMessage(msg) {
  const video =
    msg.video ||
    msg.video_note ||
    (msg.document && /^video\//.test(msg.document.mime_type || "") ? msg.document : null) ||
    msg.animation ||
    null;
  if (!video) return null;
  return { kind: "file", fileId: video.file_id, fileSize: video.file_size || 0, mimeType: video.mime_type || "video/mp4" };
}

export function splitText(text, limit = CHUNK) {
  const parts = [];
  let rest = String(text || "").trim();
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n\n", limit);
    if (cut < limit * 0.5) cut = rest.lastIndexOf("\n", limit);
    if (cut < limit * 0.5) cut = rest.lastIndexOf(" ", limit);
    if (cut <= 0) cut = limit;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

async function downloadTelegramFile(fileId, fileSize) {
  if (fileSize && fileSize > MAX_BOT_DOWNLOAD) {
    const err = new Error("FILE_TOO_BIG");
    err.code = "FILE_TOO_BIG";
    throw err;
  }
  const base = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;
  const r = await fetch(`${base}/getFile`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_id: fileId }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.result?.file_path) throw new Error(`تلجرام getFile: ${j.description || r.status}`);
  const f = await fetch(`https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${j.result.file_path}`);
  if (!f.ok) throw new Error(`تنزيل ملف تلجرام فشل: ${f.status}`);
  const len = Number(f.headers.get("content-length") || 0);
  if (len > 0 && f.body) return { stream: f.body, length: len };
  return new Uint8Array(await f.arrayBuffer());
}

export async function analyzeJob(job) {
  let meta = null;
  let fileRef;
  let uploaded = null;

  if (job.kind === "youtube") {
    fileRef = { uri: job.url }; // Gemini يقرأ روابط يوتيوب العامة مباشرة
  } else {
    let buffer;
    let mimeType = "video/mp4";
    if (job.kind === "instagram") {
      let reel;
      try {
        reel = await fetchReel(job.url);
      } catch (err) {
        // ما في فيديو: ممكن يكون منشور صور أو كاروسيل.
        if (err.code !== "REEL_NOT_FOUND") throw err;
        const post = await fetchPost(job.url);
        if (!post.videoUrl) return await analyzeImages(post);
        reel = post;
      }
      meta = reel.meta;
      buffer = await downloadVideo(reel.videoUrl);
    } else {
      buffer = await downloadTelegramFile(job.fileId, job.fileSize);
      mimeType = job.mimeType;
    }
    uploaded = await uploadVideo(buffer, mimeType);
    fileRef = { uri: uploaded.uri, mimeType: uploaded.mimeType };
  }

  try {
    if (process.env.REEL_USE_CLAUDE === "1" && hasClaude()) {
      const seen = await watch(fileRef, OBSERVE);
      try {
        return await analyze(analysisSystem(), analysisUser(seen.text, meta));
      } catch (err) {
        console.error("reel: claude fallback", err.message); // لو Claude وقع، Gemini يكمل التحليل
      }
    }
    return (await watch(fileRef, singlePass(meta))).text;
  } finally {
    if (uploaded) await deleteFile(uploaded.name);
  }
}

export function explain(err) {
  switch (err.code) {
    case "FILE_TOO_BIG":
      return "الملف أكبر من 20 ميجا وتلجرام ما بيسمح للبوت ينزله. ابعتلي رابط الريل بدل الملف، أو اضغط الفيديو قبل الإرسال.";
    case "REEL_NOT_FOUND":
      return `ما قدرت أجيب الريل للتحليل: ${err.message}\nلو الحساب خاص، نزّل الفيديو وابعتلي الملف نفسه.`;
    case "APIFY_QUOTA":
      return "رصيد خدمة السحب المجاني خلص لهذا الشهر. ابعتلي ملف الفيديو نفسه وبكمل التحليل عادي.";
    case "NO_APIFY":
      return "مفتاح خدمة السحب مش مضبوط بإعدادات المشروع. لحد ما ينضبط، ابعتلي ملف الفيديو نفسه وبحلله.";
    case "VIDEO_TOO_BIG":
      return "الفيديو أكبر من اللي بقدر أتعامل معه هلأ.";
    case "GEMINI_FAILED":
      return `نموذج الفيديو ما رد: ${err.message}\nجرّب كمان شوي، ولو تكرر خبّرني.`;
    default:
      return `صار خطأ وأنا بحلل الريل: ${String(err.message).slice(0, 300)}`;
  }
}

// ---- خيارات ما بعد التحليل (أزرار تلجرام) ----

export const CHOICES = {
  learn: {
    label: "معلومة يتعلمها mo",
    ask: "احفظ الدرس المستفاد من هذا الريل كمعرفة في الخزنة: ملف جديد في mo/معرفة/ بعنوان قصير، فيه الدرس بثلاث نقاط وكيف يطبّقه منيب في شغله، مع الرابط. ثم رد عليه بسطرين.",
  },
  post: {
    label: "فكرة منشور",
    ask: "اكتب فكرة منشور لينكدإن لمنيب بصوته مبنية على هذا الريل: زاوية واحدة، هوك جاهز، وثلاث نقاط. احفظها في mo/مسودات/ وابعتله الهوك والزاوية.",
  },
  reel: {
    label: "فكرة ريل",
    ask: "اكتب سكربت ريل لمنيب بصوته (30 إلى 45 ثانية) مبني على أسلوب هذا الريل وليس نسخة منه: هوك، ثلاث لقطات، وخاتمة. احفظه في mo/مسودات/ وابعتله الهوك.",
  },
  carousel: {
    label: "كاروسيل بصوتي",
    ask: "اكتب كاروسيل لمنيب بصوته بنفس بنية هذا المنشور وفكرته، لكن بمحتوى وأمثلة من عالمه (لينكدإن، العلامة الشخصية، الذكاء الاصطناعي للفريلانسرز والخريجين) ولا تنسخ جمله: شريحة هوك، 4 إلى 6 شرائح محتوى، وشريحة دعوة لفعل، مع كابشن. احفظه في mo/مسودات/ وابعتله نص الشرائح.",
  },
  save: {
    label: "احفظه بس",
    ask: "احفظ هذا الريل في قاعدة نوشن «📥 محفوظات mo» بحقول حفظ الريلز المعتادة، واكتب ملخصه في mo/ريلز/. ثم رد عليه برابط صفحة نوشن.",
  },
  skip: { label: "تجاهل", ask: "" },
};

export function choiceKeyboard() {
  const b = (k) => ({ text: CHOICES[k].label, callback_data: `reel:${k}` });
  return { inline_keyboard: [[b("learn"), b("post")], [b("reel"), b("carousel")], [b("save"), b("skip")]] };
}

// نص الطلب الذي يوضع في وارد mo عند اختيار زر.
export function choiceRequest(key, analysisText) {
  const c = CHOICES[key];
  if (!c || !c.ask) return null;
  const full = String(analysisText || "");
  const link = (full.match(/الرابط: (\S+)\s*$/) || [])[1] || "";
  const head = `منيب اختار لهذا الريل: «${c.label}».\n${c.ask}\nالتحليل جاهز أدناه، لا تستخدم vidIQ ولا تعيد تحليل الفيديو.${link ? `\nالرابط: ${link}` : ""}\n\n`;
  const body = full.replace(/\n*الرابط: \S+\s*$/, "");
  // المخزن صغير (بالبايت لا بالحرف): نمرر أكبر قدر من التحليل يسعه، والأهم مكتوب أولاً.
  return head + trimBytes(body, Math.max(600, INBOX_BYTES - Buffer.byteLength(head)));
}

const INBOX_BYTES = Number(process.env.MO_INBOX_BYTES) || 4200;

export function trimBytes(text, max) {
  let out = String(text || "");
  if (Buffer.byteLength(out) <= max) return out;
  out = Buffer.from(out).subarray(0, max).toString("utf8").replace(/�+$/, "");
  const cut = out.lastIndexOf("\n");
  return (cut > out.length * 0.7 ? out.slice(0, cut) : out).trimEnd() + "\n[مقطوع]";
}

export async function tgCall(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json().catch(() => ({}));
}
