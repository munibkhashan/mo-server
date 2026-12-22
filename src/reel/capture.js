// قراءة أي محتوى مرة وحدة: رابط أو ملف أو نص -> { type, meta, text, copy }.
// text: كل شي (كلام، نص شاشة، وصف المشهد، كابشن) وعليه بتنبني الخيارات. copy: المحتوى الحرفي بس، لخيار «انسخ كما هو».
import { fetchReel, downloadVideo } from "./apify.js";
import { fetchPost } from "./images.js";
import { fetchTikTok, fetchFacebook, fetchX } from "./sources.js";
import { readArticle, plain } from "./article.js";
import { uploadVideo, deleteFile, generate, filePart } from "./gemini.js";
import { downloadTelegramFile } from "./index.js";
import { READ_VIDEO, READ_FILE, readImages } from "./tasks.js";

const fail = (code, message) => Object.assign(new Error(message || code), { code });
const IG_POST = /^https?:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(?:share\/)?(?:reels?|p|tv)\/[\w-]+/i;

export function platform(url) {
  let h; try { h = new URL(url).hostname.toLowerCase().replace(/^(?:www|m|mobile|web|l|lm)\./, ""); } catch { return "web"; }
  const is = (...d) => d.some((x) => h === x || h.endsWith("." + x));
  if (is("instagram.com")) return IG_POST.test(url) ? "instagram" : "web";
  if (is("youtube.com", "youtu.be") && youtubeId(url)) return "youtube";
  if (is("tiktok.com")) return "tiktok";
  // about.fb.com و developers.facebook.com مواقع عادية، مش منشورات.
  if (/^(?:[a-z]{2}-[a-z]{2}\.)?facebook\.com$|^fb\.(?:watch|com)$/.test(h)) return "facebook";
  if (is("x.com", "twitter.com") && /\/status\/\d+/.test(url)) return "x";
  if (is("linkedin.com", "lnkd.in")) return "linkedin";
  return "web";
}
const NAMES = { instagram: "إنستغرام", youtube: "يوتيوب", tiktok: "تيك توك", facebook: "فيسبوك", x: "X", linkedin: "لينكدإن" };
export function platformName(url) {
  const p = platform(url);
  if (NAMES[p]) return NAMES[p];
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "رابط"; }
}
function youtubeId(url) {
  try { const u = new URL(url); return u.hostname.endsWith("youtu.be") ? u.pathname.slice(1).split("/")[0] : u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]+)/) || [])[1] || ""; } catch { return ""; }
}

// يقسم رد القراءة على العناوين ===كذا===
export function sections(text) {
  const out = {}; let k = "";
  for (const line of String(text).split("\n")) {
    const m = line.match(/^\s*=+\s*([^=]+?)\s*=+\s*$/);
    if (m) { k = m[1]; out[k] = []; } else if (k) out[k].push(line);
  }
  for (const x of Object.keys(out)) { out[x] = out[x].join("\n").trim(); if (/^لا يوجد\.?$/.test(out[x])) out[x] = ""; }
  return out;
}
const join = (pairs) => pairs.filter(([, v]) => v && v.trim()).map(([h, v]) => `${h}\n${v.trim()}`).join("\n\n");

async function withFiles(sources, prompt, opts) {
  const ups = [];
  try {
    for (const s of sources) ups.push(await uploadVideo(s.src, s.mimeType));
    return await generate([...ups.map((u) => filePart({ uri: u.uri, mimeType: u.mimeType })), { text: prompt }], { temperature: 0, ...opts });
  } finally { for (const u of ups) await deleteFile(u.name); }
}

function fromVideo(read, meta) {
  const s = sections(read.text), cap = (meta && meta.caption) || "";
  const spoken = s["الكلام"], screen = s["النص على الشاشة"];
  const known = "الكلام" in s || "النص على الشاشة" in s;
  const body = known ? join([["🎙️ الكلام", spoken], ["🔤 النص على الشاشة", screen], ["📝 الكابشن", cap]]) : read.text;
  return { type: "video", meta, text: join([["الكلام", spoken], ["النص على الشاشة", screen], ["المشهد", s["المشهد"]], ["الكابشن", cap]]) || read.text, copy: body || "الفيديو ما فيه كلام ولا نص مكتوب.", cut: read.cut };
}
function fromImages(read, meta, count, total) {
  const s = sections(read.text), cap = (meta && meta.caption) || "";
  const written = "النص" in s ? s["النص"] : read.text;
  return {
    type: "images", meta, count, cut: read.cut,
    text: join([["النص المكتوب", written], ["المشهد", s["المشهد"]], ["الكابشن", cap]]),
    copy: join([[count > 1 ? "🖼️ الشرائح" : "🔤 النص", written], ["📝 الكابشن", cap]]) || "الصورة ما فيها نص.",
    note: total > count ? `قرأت أول ${count} من ${total}` : "",
  };
}
const fromText = (text, meta, extra = {}) => ({ type: "post", meta, text, copy: text, ...extra });

async function readVideo(videoUrl, meta) { return fromVideo(await withFiles([{ src: await downloadVideo(videoUrl), mimeType: "video/mp4" }], READ_VIDEO), meta); }
async function readImageUrls(urls, meta, total) {
  const files = [];
  for (const u of urls) {
    try {
      const r = await fetch(u); if (!r.ok) continue;
      const type = (r.headers.get("content-type") || "").split(";")[0];
      const len = Number(r.headers.get("content-length") || 0);
      files.push({ src: len > 0 && r.body ? { stream: r.body, length: len } : new Uint8Array(await r.arrayBuffer()), mimeType: /^image\//.test(type) ? type : "image/jpeg" });
      if (files.length >= 8) break;
    } catch {}
  }
  if (!files.length) return null;
  return fromImages(await withFiles(files, readImages(files.length)), meta, files.length, total || files.length);
}
// منشور ممكن يكون فيديو، صور، أو نص بس.
async function readPost(p, minText = 1) {
  if (p.videoUrl) { try { return await readVideo(p.videoUrl, p.meta); } catch (e) { if (!p.text) throw e; console.error("post video", e.message); return fromText(p.text, p.meta, { note: "ما قدرت أفتح الفيديو نفسه، هاد نص المنشور بس" }); } }
  if (p.images && p.images.length) { const r = await readImageUrls(p.images, p.meta, p.total); if (r) return r; }
  if (p.text && p.text.length >= minText) return fromText(p.text, p.meta);
  throw fail("REEL_NOT_FOUND", "المنشور ما فيه نص ولا فيديو بقدر أوصله");
}

async function captureUrl(url) {
  const kind = platform(url);
  if (kind === "youtube") {
    const short = /\/shorts\//.test(url);
    const read = await generate([filePart({ uri: `https://www.youtube.com/watch?v=${youtubeId(url)}` }), { text: READ_VIDEO }], { temperature: 0, lowRes: !short });
    return fromVideo(read, { url });
  }
  if (kind === "instagram") {
    const clean = url.match(IG_POST)[0] + "/";
    let reel;
    try { reel = await fetchReel(clean); } catch (e) { if (e.code !== "REEL_NOT_FOUND") throw e; }
    if (reel) return await readVideo(reel.videoUrl, reel.meta);
    const post = await fetchPost(clean);
    return await readPost({ ...post, text: post.meta.caption });
  }
  if (kind === "tiktok") return await readPost(await fetchTikTok(url));
  if (kind === "facebook") return await readPost(await fetchFacebook(url));
  if (kind === "x") {
    const x = await fetchX(url), text = plain(x.html);
    if (!text) throw fail("PAGE_BLOCKED", "X ما رجّع نص المنشور");
    return fromText(text, { url, owner: x.owner }, { note: /pic\.(?:twitter|x)\.com/.test(text) ? "المنشور فيه صورة أو فيديو ما بوصلهم من X، هاد النص بس" : "" });
  }
  const a = await readArticle(url);
  if (a.file) return await readFileResponse(a.file, a.mimeType, { url });
  const meta = { url, owner: a.owner || null, postedAt: a.postedAt || null };
  const text = a.title && !a.text.startsWith(a.title) ? `${a.title}\n\n${a.text}` : a.text;
  const note = a.partial ? "الموقع بيعطي مقتطف بس، مش النص كامل" : a.viaModel ? "الموقع ما بيعطي نصه مباشرة، فقرأته عن طريق Google. ممكن يكون في فرق بسيط عن الأصل" : "";
  return { type: kind === "linkedin" ? "post" : "article", title: a.title || "", meta, text: text.slice(0, 120000), copy: text.slice(0, 120000), note };
}

async function readFileResponse(r, mimeType, meta) {
  const len = Number(r.headers.get("content-length") || 0);
  return await readFile(len > 0 && r.body ? { stream: r.body, length: len } : new Uint8Array(await r.arrayBuffer()), mimeType, meta);
}
async function readFile(src, mimeType, meta) {
  if (/^video\//.test(mimeType)) return fromVideo(await withFiles([{ src, mimeType }], READ_VIDEO), meta);
  if (/^image\//.test(mimeType)) return fromImages(await withFiles([{ src, mimeType }], readImages(1)), meta, 1, 1);
  const g = await withFiles([{ src, mimeType }], READ_FILE);
  return { type: "file", meta, text: g.text, copy: g.text, cut: g.cut };
}

// share: { url } أو { files: [{fileId, fileSize, mimeType}] } أو { text }
export async function capture(share) {
  if (share.url) return await captureUrl(share.url);
  if (share.files && share.files.length) {
    const meta = share.note ? { caption: share.note } : null;
    const files = share.files.slice(0, 8);
    if (files.length === 1) return await readFile(await downloadTelegramFile(files[0].fileId, files[0].fileSize), files[0].mimeType, meta);
    const imgs = files.filter((f) => /^image\//.test(f.mimeType));
    if (!imgs.length) return await readFile(await downloadTelegramFile(files[0].fileId, files[0].fileSize), files[0].mimeType, meta);
    const src = [];
    for (const f of imgs) src.push({ src: await downloadTelegramFile(f.fileId, f.fileSize), mimeType: f.mimeType });
    return fromImages(await withFiles(src, readImages(src.length)), meta, src.length, share.files.length);
  }
  return fromText(share.text || "", null);
}
