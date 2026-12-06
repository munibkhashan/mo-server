// المنشورات الصورية والكاروسيل: جلب الصور -> قراءة الشرائح (Gemini) -> تحليل جاهز للإرسال.

import { LAWS, formatMeta } from "./prompts.js";

const BASE = "https://generativelanguage.googleapis.com";
const DEFAULT_MODELS = "gemini-3.5-flash,gemini-3.5-flash-lite,gemini-3-flash-preview";
const MAX_IMAGES = 8; // each slide costs two outgoing requests, and a run is capped at 50
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

const num = (v) => (typeof v === "number" && v >= 0 ? v : null);

// يجلب منشوراً عادياً (صورة، كاروسيل، أو فيديو لم يرجعه أكتور الريلز).
export async function fetchPost(url) {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw fail("NO_APIFY", "APIFY_TOKEN غير موجود");
  const actor = process.env.APIFY_POST_ACTOR || "apify~instagram-scraper";
  const res = await fetch(
    `https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?token=${encodeURIComponent(token)}&timeout=150&format=json`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ directUrls: [url], resultsType: "posts", resultsLimit: 1, addParentData: false }),
    }
  );
  if (res.status === 402 || res.status === 403) throw fail("APIFY_QUOTA", "رصيد Apify الشهري خلص أو الحساب موقوف");
  if (!res.ok) throw fail("APIFY_FAILED", `Apify ${res.status}`);
  const items = await res.json().catch(() => []);
  const item = Array.isArray(items) ? items.find((x) => x && (x.displayUrl || x.videoUrl || (x.images && x.images.length))) : null;
  if (!item) throw fail("REEL_NOT_FOUND", "ما رجع محتوى (المنشور خاص أو محذوف)");

  let images = Array.isArray(item.images) && item.images.length ? item.images : [];
  if (!images.length && Array.isArray(item.childPosts)) images = item.childPosts.map((c) => c && c.displayUrl).filter(Boolean);
  if (!images.length && item.displayUrl) images = [item.displayUrl];

  return {
    videoUrl: item.videoUrl && images.length <= 1 ? item.videoUrl : null,
    images: images.slice(0, MAX_IMAGES),
    total: images.length,
    meta: {
      url: item.url || url,
      owner: item.ownerUsername || null,
      caption: item.caption || "",
      likes: num(item.likesCount),
      comments: num(item.commentsCount),
      plays: num(item.videoPlayCount),
      views: num(item.videoViewCount),
      duration: null,
      postedAt: item.timestamp || null,
      audio: null,
    },
  };
}

import { uploadVideo, deleteFile } from "./gemini.js";

async function download(url) {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const len = Number(r.headers.get("content-length") || 0);
    const type = (r.headers.get("content-type") || "image/jpeg").split(";")[0];
    const mime = /^image\//.test(type) ? type : "image/jpeg";
    let src;
    if (len > 0 && r.body) {
      if (len > MAX_IMAGE_BYTES) return null;
      src = { stream: r.body, length: len };
    } else {
      src = new Uint8Array(await r.arrayBuffer());
      if (!src.length || src.length > MAX_IMAGE_BYTES) return null;
    }
    const up = await uploadVideo(src, mime);
    return { name: up.name, file_data: { file_uri: up.uri, mime_type: up.mimeType || mime } };
  } catch {
    return null;
  }
}

export function carouselPrompt(meta, count, total) {
  return `هذه صور منشور إنستغرام (${count} ${count === 1 ? "صورة" : "شريحة"} بالترتيب${total > count ? `، من أصل ${total}` : ""}). اقرأها بدقة وحللها لمنيب خشان، وهدفه يعمل منشوراً بنفس البنية والفكرة لكن بصوته ومحتواه.

بيانات المنشور:
${formatMeta(meta)}

قوانين المحتوى عند منيب:
${LAWS}

شكل الرد (رسالة تلجرام):
- نص عادي فقط. ممنوع ماركداون: لا نجوم ولا # ولا جداول.
- عربي يومي قريب من لهجة غزة، جمل قصيرة، بلا كلمات منمّقة وبلا شرطة طويلة.
- الكلمات الإنجليزية (أسماء أدوات ومصطلحات) تُكتب داخل الجملة نفسها، مش بسطر لحالها.
- لا تتجاوز 450 كلمة. إذا ضاق المكان اختصر الأقسام الأخيرة ولا تختصر قسم الشرائح.

الأقسام بهذا الترتيب، كل عنوان في سطر لوحده:

الخلاصة
سطر واحد: عن شو المنشور.

الشرائح
لكل شريحة سطر يبدأ برقمها، ثم كل النص المكتوب عليها حرفياً وبلغته: العنوان أولاً ثم باقي النص. لا تختصر ولا تعيد الصياغة ولا تترجم. إذا الشريحة صورة بلا نص، صف ما فيها بخمس كلمات.

البنية
سطر لكل شريحة: دورها (هوك، مشكلة، مثال، خطوة، دليل، ربط، دعوة لفعل) وبأي أسلوب كُتبت (سؤال، رقم، قصة، مقارنة، أمر). ثم سطر واحد: شو اللي بيخلّي القارئ يكمّل للشريحة اللي بعدها.

الكابشن
سطران: كيف بدأ، وشو الدعوة لفعل فيه.

بميزان القوانين
سمِّ القانون بالرقم والاسم، وقل وين التزم فيه المنشور ووين كسره.

التصميم
سطر واحد: الألوان، الخط، وتوزيع النص والصورة.

الأرقام
المتوفر فقط.

إذا نص غير مقروء قل ذلك ولا تخمّن. لا تمدح بلا دليل.`;
}

export async function analyzeImages(post) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw fail("NO_GEMINI", "GEMINI_API_KEY غير موجود");
  const ups = [];
  for (const u of post.images) { const d = await download(u); if (d) ups.push(d); }
  if (!ups.length) throw fail("REEL_NOT_FOUND", "ما قدرت أنزّل صور المنشور");
  const parts = ups.map((u) => ({ file_data: u.file_data }));
  parts.push({ text: carouselPrompt(post.meta, parts.length, post.total) });
  try { return await ask(parts, key); } finally { for (const u of ups.slice(0, 4)) await deleteFile(u.name); }
}

async function ask(parts, key) {

  const models = (process.env.GEMINI_MODELS || DEFAULT_MODELS).split(",").map((s) => s.trim()).filter(Boolean);
  const errors = [];
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(`${BASE}/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0.4 } }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
        if (text) return text;
        errors.push(`${model}: رد فاضي`);
        break;
      }
      if ((res.status === 503 || res.status === 500) && attempt === 0) { await new Promise((r) => setTimeout(r, 4000)); continue; }
      errors.push(`${model}: ${res.status} ${(json.error?.message || "").slice(0, 90)}`);
      break;
    }
  }
  const last = errors.join(" | ").slice(0, 600);
  throw fail("GEMINI_FAILED", `Gemini فشل: ${last}`);
}
