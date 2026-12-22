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
// أكبر كتلة <tag>...</tag>. مرور واحد، بدون regex ممكن يعلق على صفحة وسومها مش مسكّرة.
function longest(html, tag) {
  const low = html.toLowerCase(), open = "<" + tag, close = "</" + tag;
  let best = "", i = low.indexOf(open);
  while (i >= 0) {
    const b = low.indexOf(close, i); if (b < 0) break;
    if (b - i > best.length) best = html.slice(i, b);
    i = low.indexOf(open, b);
  }
  return best;
}

const CONTENT = new Set(["p", "h1", "h2", "h3", "h4", "li", "blockquote", "pre"]);
const BLOCK = new Set([...CONTENT, "div", "section", "article", "main", "ul", "ol", "table", "tr", "td", "th", "figure", "figcaption", "h5", "h6", "dl", "dt", "dd", "hr", "body"]);
// يمشي على الصفحة وسم وسم مرة وحدة، ويجمع فقراتها. اللي معظمه روابط (قوائم، «اقرأ أيضاً») بينترك.
function paragraphs(html) {
  const out = []; let buf = "", links = 0, inA = false, kind = "";
  const flush = () => {
    const t = decode(buf).replace(/[ \t\u00a0\r]+/g, " ").replace(/ *\n */g, "\n").trim();
    const linky = links > buf.trim().length * 0.6;
    if (t && !(linky && t.length < 200) && (kind === "li" ? t.length >= 25 : CONTENT.has(kind) || t.length >= 80) && out[out.length - 1] !== t) out.push(kind === "li" ? "• " + t : t);
    buf = ""; links = 0;
  };
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i), end = lt < 0 ? html.length : lt;
    if (end > i) { const t = html.slice(i, end).replace(/\s+/g, " "); buf += t; if (inA) links += t.length; }
    if (lt < 0) break;
    if (html.startsWith("<!--", lt)) { const e = html.indexOf("-->", lt); if (e < 0) break; i = e + 3; continue; }
    const gt = html.indexOf(">", lt); if (gt < 0) break;
    const m = /^<(\/?)([a-z][a-z0-9]*)/i.exec(html.slice(lt, lt + 24)), tag = m ? m[2].toLowerCase() : "";
    if (tag === "a") inA = !m[1];
    else if (tag === "br") buf += "\n";
    else if (BLOCK.has(tag)) { flush(); kind = m[1] ? "" : tag; }
    i = gt + 1;
  }
  flush();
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
  // لينكدإن بيلزق عدد التعليقات بآخر نص المنشور.
  const snippet = plain(meta["og:description"] || meta.description || "").replace(/[\s\u200e\u200f]*\|[^|\n]{0,40}LinkedIn[\s\u200e\u200f]*$/, "");
  const info = { title: title.trim(), owner: meta["og:site_name"] || meta.author || null, postedAt: meta["article:published_time"] || null, snippet };
  // بمواقع السوشيال نص الصفحة غالباً شاشة تسجيل دخول، فبنثق بس ببيانات المنشور نفسها.
  if (social) return { ...info, title: "", social: true, text: ld.length >= 80 ? ld : "" };
  if (para.length >= 400 && para.length >= ld.length * 0.7) return { ...info, text: para };
  return { ...info, text: ld.length >= 300 ? ld : para.length >= 400 ? para : "" };
}

export async function fetchPage(url) {
  let r;
  try { r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(25000), headers: { "User-Agent": "Mozilla/5.0 (compatible; MoReader/1.0)", Accept: "text/html,application/xhtml+xml,*/*;q=0.8", "Accept-Language": "ar,en;q=0.8" } }); }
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
  if (page.social && page.snippet && page.snippet.length >= 200) return { ...page, text: page.snippet, partial: /(?:…|\.\.\.)$/.test(page.snippet) };
  // الموقع مسكّر أو نصه بيتحمّل بالجافاسكربت.
  try {
    const g = await generate([{ text: `افتح هذا الرابط واقرأ محتواه الأساسي (المقال أو المنشور فقط، بلا قوائم ولا إعلانات ولا تعليقات):\n${url}\n\nاكتب العنوان بأول سطر، ثم نص المحتوى كاملاً قدر الإمكان بلغته الأصلية وبدون رأي ولا تلخيص. إذا ما قدرت تفتح الرابط اكتب فقط: NO_ACCESS` }], { temperature: 0, tools: [{ url_context: {} }], maxModels: 2, timeout: 40000 });
    const um = g.candidate.urlContextMetadata || g.candidate.url_context_metadata || {};
    const tries = um.urlMetadata || um.url_metadata || [];
    const opened = tries.some((t) => /SUCCESS/.test(t.urlRetrievalStatus || t.url_retrieval_status || ""));
    if (opened && !/NO_ACCESS/.test(g.text) && g.text.length >= 200) return { ...page, blocked: undefined, text: g.text, viaModel: true };
  } catch (e) { console.error("url_context", e.message); }
  if (page.snippet && page.snippet.length >= 80) return { ...page, text: page.snippet, partial: !page.social || /(?:…|\.\.\.)$/.test(page.snippet) };
  throw fail("PAGE_BLOCKED", page.blocked || "الموقع ما بيعطي نص الصفحة");
}
