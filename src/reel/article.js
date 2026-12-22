// مقال أو أي صفحة ويب: من الرابط إلى نص نظيف.
// أول إشي بنقرأ الصفحة مباشرة (النص حرفي). إذا الموقع ما بيعطي نصه، Gemini بيفتح الرابط من عنده.
import { generate } from "./gemini.js";

const MAX_HTML = 1_500_000;
const fail = (code, message) => Object.assign(new Error(message || code), { code });
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", hellip: "…", ndash: "–", mdash: "،", zwnj: "\u200c", rlm: "", lrm: "" };

export function decode(s) {
  return String(s || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    if (e[0] === "#") { const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ""; }
    return NAMED[e.toLowerCase()] ?? m;
  });
}
export const plain = (html) => decode(String(html || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/[ \t\u00a0]+/g, " ").replace(/ *\n */g, "\n").trim();

// يشيل كل كتلة من <tag إلى </tag> بدون regex ثقيل.
function drop(html, tag) {
  const low = html.toLowerCase(), open = "<" + tag, close = "</" + tag;
  let out = "", i = 0;
  for (;;) {
    let a = low.indexOf(open, i);
    while (a >= 0 && /[a-z0-9-]/.test(low[a + open.length] || "")) a = low.indexOf(open, a + 1);
    if (a < 0) return out + html.slice(i);
    out += html.slice(i, a);
    const b = low.indexOf(close, a);
    if (b < 0) return out;
    const e = low.indexOf(">", b);
    if (e < 0) return out;
    i = e + 1;
  }
}

function attr(tag, name) { const m = tag.match(new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i")); return m ? decode(m[1] ?? m[2]) : ""; }
function metaOf(html) {
  const out = {};
  for (const t of html.match(/<meta\b[^>]*>/gi) || []) { const k = (attr(t, "property") || attr(t, "name")).toLowerCase(); if (k && !out[k]) out[k] = attr(t, "content"); }
  return out;
}
function ldBody(html) {
  let best = "";
  const visit = (o, d = 0) => {
    if (!o || d > 6) return;
    if (Array.isArray(o)) return o.forEach((x) => visit(x, d + 1));
    if (typeof o !== "object") return;
    if (typeof o.articleBody === "string" && o.articleBody.length > best.length) best = o.articleBody;
    for (const k of ["@graph", "mainEntity", "sharedContent", "mainEntityOfPage"]) visit(o[k], d + 1);
  };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { visit(JSON.parse(m[1].trim())); } catch {} }
  return plain(best);
}
function longest(html, tag) {
  let best = "";
  for (const m of html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "gi"))) if (m[1].length > best.length) best = m[1];
  return best;
}
function paragraphs(html) {
  const out = [];
  for (const m of html.matchAll(/<(p|h[1-4]|li|blockquote|pre)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const tag = m[1].toLowerCase(), t = plain(m[2]);
    if (!t) continue;
    if (tag === "li" && (t.length < 25 || /^\s*<a\b[\s\S]*<\/a>\s*$/i.test(m[2]))) continue; // روابط قوائم
    if (out[out.length - 1] === t) continue;
    out.push(tag === "li" ? "• " + t : t);
  }
  return out.join("\n\n");
}

export function parseArticle(html, url = "") {
  html = html.slice(0, MAX_HTML);
  const meta = metaOf(html);
  const title = meta["og:title"] || plain((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  const ld = ldBody(html);
  let body = html;
  for (const t of ["script", "style", "noscript", "svg", "template", "nav", "header", "footer", "aside", "form", "button", "iframe"]) body = drop(body, t);
  const pick = [longest(body, "article"), longest(body, "main"), body].map(paragraphs);
  const para = pick.find((t) => t.length >= 400) || pick[2] || "";
  const social = /(?:linkedin\.com|threads\.(?:net|com)|instagram\.com|facebook\.com|reddit\.com)/i.test(url);
  const snippet = plain(meta["og:description"] || meta.description || "");
  const info = { title: title.trim(), owner: meta["og:site_name"] || meta.author || null, postedAt: meta["article:published_time"] || null, snippet };
  // بمواقع السوشيال نص الصفحة غالباً شاشة تسجيل دخول، فبنثق بس ببيانات المنشور نفسها.
  if (social) return { ...info, text: ld.length >= 80 ? ld : "" };
  if (para.length >= 400 && para.length >= ld.length * 0.7) return { ...info, text: para };
  return { ...info, text: ld.length >= 300 ? ld : para.length >= 400 ? para : "" };
}

export async function fetchPage(url) {
  let r;
  try { r = await fetch(url, { redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (compatible; MoReader/1.0)", Accept: "text/html,application/xhtml+xml,*/*;q=0.8", "Accept-Language": "ar,en;q=0.8" } }); }
  catch (e) { return { blocked: e.message }; }
  const type = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!r.ok) return { blocked: `الموقع رد ${r.status}` };
  if (/^(?:application\/pdf|image\/|video\/|audio\/)/.test(type)) return { file: r, mimeType: type };
  if (type && !/html|xml|text\/plain/.test(type)) return { blocked: `نوع ملف مش مدعوم: ${type}` };
  const buf = await r.arrayBuffer();
  const head = new TextDecoder("latin1").decode(buf.slice(0, 2048));
  const cs = ((r.headers.get("content-type") || "").match(/charset=["']?([\w-]+)/i) || head.match(/charset=["']?([\w-]+)/i) || [])[1] || "utf-8";
  let html; try { html = new TextDecoder(cs).decode(buf); } catch { html = new TextDecoder().decode(buf); }
  if (type === "text/plain") return { text: html.trim(), title: "" };
  return parseArticle(html, r.url || url);
}

export async function readArticle(url) {
  const page = await fetchPage(url);
  if (page.file || page.text) return page;
  // الموقع مسكّر أو نصه بيتحمّل بالجافاسكربت.
  try {
    const g = await generate([{ text: `افتح هذا الرابط واقرأ محتواه الأساسي (المقال أو المنشور فقط، بلا قوائم ولا إعلانات ولا تعليقات):\n${url}\n\nاكتب العنوان بأول سطر، ثم نص المحتوى كاملاً قدر الإمكان بلغته الأصلية وبدون رأي ولا تلخيص. إذا ما قدرت تفتح الرابط اكتب فقط: NO_ACCESS` }], { temperature: 0, tools: [{ url_context: {} }] });
    const um = g.candidate.urlContextMetadata || g.candidate.url_context_metadata || {};
    const tries = um.urlMetadata || um.url_metadata || [];
    const opened = tries.some((t) => /SUCCESS/.test(t.urlRetrievalStatus || t.url_retrieval_status || ""));
    if (opened && !/NO_ACCESS/.test(g.text) && g.text.length >= 200) return { ...page, blocked: undefined, text: g.text, viaModel: true };
  } catch (e) { console.error("url_context", e.message); }
  if (page.snippet && page.snippet.length >= 80) return { ...page, text: page.snippet, partial: true };
  throw fail("PAGE_BLOCKED", page.blocked || "الموقع ما بيعطي نص الصفحة");
}
