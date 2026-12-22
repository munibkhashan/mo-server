import { Buffer } from "node:buffer";
// أدوات مشتركة: ملفات تلجرام، تقطيع الرسائل، نص الأخطاء، وأزرار ما بعد التحليل الكامل.
const MAX_BOT_DOWNLOAD = 20 * 1024 * 1024; // حد تنزيل البوتات من تلجرام
const CHUNK = 3900; // حد رسالة تلجرام 4096 حرف

// التحليل يشتغل فقط إذا مفتاح نموذج الفيديو موجود؛ بدونه البوت يتصرف كما كان.
export function reelEnabled() {
  return !!process.env.GEMINI_API_KEY;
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

export async function downloadTelegramFile(fileId, fileSize) {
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

export function explain(err) {
  switch (err.code) {
    case "FILE_TOO_BIG":
      return "الملف أكبر من 20 ميجا وتلجرام ما بيسمح للبوت ينزله. ابعتلي رابط الريل بدل الملف، أو اضغط الفيديو قبل الإرسال.";
    case "REEL_NOT_FOUND":
      return `ما قدرت أجيب المحتوى: ${err.message}\nلو الحساب خاص، نزّل الفيديو وابعتلي الملف، أو صوّر الشاشة وابعتلي الصورة.`;
    case "PAGE_BLOCKED":
      return `ما قدرت أقرأ الصفحة: ${err.message}\nانسخ النص وابعته كرد (Reply) على هالرسالة، أو صوّر الشاشة وابعتلي الصورة، وبكمّل منها.`;
    case "APIFY_QUOTA":
      return "رصيد خدمة السحب المجاني خلص لهذا الشهر. ابعتلي ملف الفيديو نفسه وبكمّل عادي.";
    case "NO_APIFY":
      return "مفتاح خدمة السحب مش مضبوط بإعدادات المشروع. لحد ما ينضبط، ابعتلي ملف الفيديو نفسه.";
    case "VIDEO_TOO_BIG":
      return "الفيديو أكبر من اللي بقدر أتعامل معه هلأ.";
    case "GEMINI_FAILED":
      return `نموذج الفيديو ما رد: ${err.message}\nجرّب كمان شوي، ولو تكرر خبّرني.`;
    default:
      return `صار خطأ وأنا بقرأ المحتوى: ${String(err.message).slice(0, 300)}`;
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
  // بنمرر أكبر قدر من التحليل بيسعه الطلب، والأهم مكتوب أولاً.
  return head + trimBytes(body, Math.max(600, INBOX_BYTES - Buffer.byteLength(head)));
}

const INBOX_BYTES = Number(process.env.MO_INBOX_BYTES) || 12000;

export function trimBytes(text, max) {
  let out = String(text || "");
  if (Buffer.byteLength(out) <= max) return out;
  out = Buffer.from(out).subarray(0, max).toString("utf8").replace(/�+$/, "");
  const cut = out.lastIndexOf("\n");
  return (cut > out.length * 0.7 ? out.slice(0, cut) : out).trimEnd() + "\n[مقطوع]";
}
