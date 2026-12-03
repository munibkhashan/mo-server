// مشاهدة الفيديو عبر Gemini API (الطبقة المجانية).
// رفع الملف بـ File API ثم generateContent. نجرب أكثر من نموذج بالترتيب
// لأن أسماء النماذج المجانية بتتغير؛ عدّل GEMINI_MODELS من إعدادات المشروع.

const BASE = 'https://generativelanguage.googleapis.com';
const DEFAULT_MODELS = 'gemini-3.5-flash,gemini-3-flash-preview,gemini-2.5-flash';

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
export async function watch(fileRef, prompt) {
  const fileData = { file_uri: fileRef.uri };
  if (fileRef.mimeType) fileData.mime_type = fileRef.mimeType;

  const body = {
    contents: [{ parts: [{ file_data: fileData }, { text: prompt }] }],
    generationConfig: { temperature: 0.4 },
  };

  let lastError = '';
  for (const model of models()) {
    const res = await fetch(`${BASE}/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': key(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      const text = (json.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('')
        .trim();
      if (text) return { text, model };
      lastError = `${model}: رد فاضي (${json.candidates?.[0]?.finishReason || json.promptFeedback?.blockReason || 'بدون سبب'})`;
      continue;
    }
    lastError = `${model}: ${res.status} ${json.error?.message || ''}`.slice(0, 300);
    // 404 نموذج غير موجود، 429 حد مجاني، 400/403 غير متاح لهذا المفتاح: جرّب التالي.
    if (![400, 403, 404, 429, 500, 503].includes(res.status)) break;
  }
  const err = new Error(`Gemini فشل: ${lastError}`);
  err.code = 'GEMINI_FAILED';
  throw err;
}
