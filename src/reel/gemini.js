// مشاهدة الفيديو عبر Gemini API (الطبقة المجانية).
// رفع الملف بـ File API ثم generateContent. نجرب أكثر من نموذج بالترتيب
// لأن أسماء النماذج المجانية بتتغير؛ عدّل GEMINI_MODELS من إعدادات المشروع.

const BASE = 'https://generativelanguage.googleapis.com';
// الأخير اسم عام بيأشر دايماً لأحدث نموذج، حتى ما نوقف لما Google تسكّر اسم قديم.
const DEFAULT_MODELS = 'gemini-3.5-flash,gemini-3.5-flash-lite,gemini-3-flash-preview,gemini-flash-latest';

function key() {
  const k = process.env.GEMINI_API_KEY;
  if (!k) {
    const err = new Error('GEMINI_API_KEY غير موجود');
    err.code = 'NO_GEMINI';
    throw err;
  }
  return k;
}

function models() {
  return (process.env.GEMINI_MODELS || DEFAULT_MODELS)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// src: Buffer/Uint8Array, or { stream, length } to pass a download straight through without holding it in memory.
export async function uploadVideo(src, mimeType = 'video/mp4') {
  const length = src.stream ? src.length : src.length;
  const start = await fetch(`${BASE}/upload/v1beta/files`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': key(),
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(length),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: `reel-${Date.now()}` } }),
  });
  const uploadUrl = start.headers.get('x-goog-upload-url');
  if (!start.ok || !uploadUrl) {
    throw new Error(`بدء الرفع لـ Gemini فشل: ${start.status}`);
  }

  let body = src;
  if (src.stream) {
    // FixedLengthStream gives the request a Content-Length while the bytes flow through.
    const fixed = new FixedLengthStream(length);
    src.stream.pipeTo(fixed.writable).catch(() => {});
    body = fixed.readable;
  }
  const up = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
    body,
  });
  const json = await up.json().catch(() => ({}));
  if (!up.ok || !json.file) throw new Error(`رفع الملف لـ Gemini فشل: ${up.status}`);

  // ننتظر انتهاء المعالجة قبل ما نسأل عن الفيديو.
  let file = json.file;
  const deadline = Date.now() + 100_000;
  while (file.state === 'PROCESSING') {
    if (Date.now() > deadline) throw new Error('معالجة الفيديو عند Gemini طوّلت');
    await sleep(5000);
    const r = await fetch(`${BASE}/v1beta/${file.name}`, { headers: { 'x-goog-api-key': key() } });
    file = await r.json();
  }
  if (file.state === 'FAILED') throw new Error('Gemini ما قدر يعالج الفيديو');
  return { uri: file.uri, name: file.name, mimeType: file.mimeType || mimeType };
}

export async function deleteFile(name) {
  try {
    await fetch(`${BASE}/v1beta/${name}`, { method: 'DELETE', headers: { 'x-goog-api-key': key() } });
  } catch {
    // الملفات بتنحذف تلقائياً بعد فترة؛ الفشل هون مش مهم
  }
}

// fileRef: { uri, mimeType } لملف مرفوع، أو { uri } لرابط يوتيوب عام.
export const filePart = (ref) => ({ file_data: { file_uri: ref.uri, ...(ref.mimeType ? { mime_type: ref.mimeType } : {}) } });

// parts: أجزاء الطلب. opts: temperature، lowRes للفيديو الطويل، tools (مثل url_context).
export async function generate(parts, opts = {}) {
  const body = {
    contents: [{ parts }],
    generationConfig: { temperature: opts.temperature ?? 0.4, ...(opts.lowRes ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' } : {}) },
    ...(opts.tools ? { tools: opts.tools } : {}),
  };
  const errors = [];
  for (const model of models().slice(0, opts.maxModels || 9)) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let res, json;
      try {
        res = await fetch(`${BASE}/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'x-goog-api-key': key(), 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(opts.timeout || 150_000),
        });
        json = await res.json().catch(() => ({}));
      } catch (e) {
        if (e.code === 'NO_GEMINI') throw e;
        errors.push(`${model}: ما رد بالوقت`);
        break;
      }
      if (res.ok) {
        const c = json.candidates?.[0] || {};
        const text = (c.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
        if (text) return { text, model, candidate: c, cut: c.finishReason === 'MAX_TOKENS' };
        errors.push(`${model}: رد فاضي (${c.finishReason || json.promptFeedback?.blockReason || 'بدون سبب'})`);
        break;
      }
      // ضغط مؤقت عند Google: نستنى شوي ونجرب نفس النموذج مرة ثانية.
      if ((res.status === 503 || res.status === 500) && attempt === 0) { await sleep(4000); continue; }
      errors.push(`${model}: ${res.status} ${(json.error?.message || '').slice(0, 90)}`);
      break;
    }
  }
  const err = new Error(`Gemini فشل: ${errors.join(' | ').slice(0, 600)}`);
  err.code = 'GEMINI_FAILED';
  throw err;
}
