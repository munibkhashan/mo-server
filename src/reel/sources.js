// تيك توك، فيسبوك، و X: من الرابط إلى { text, meta, videoUrl, images }.
// أسماء الحقول بتختلف بين أدوات Apify وبتتغير، فبندوّر على الفيديو والصور والنص أينما كانوا بالنتيجة.

const MAX_IMAGES = 8;
const fail = (code, message) => Object.assign(new Error(message || code), { code });
const num = (...v) => { for (const x of v) if (typeof x === "number" && x >= 0) return x; return null; };
const str = (...v) => { for (const x of v) if (typeof x === "string" && x.trim()) return x.trim(); return ""; };

async function runActor(actor, input) {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw fail("NO_APIFY", "APIFY_TOKEN غير موجود");
  const res = await fetch(`https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?token=${encodeURIComponent(token)}&timeout=170&format=json`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
  });
  if (res.status === 402) throw fail("APIFY_QUOTA", "رصيد Apify الشهري خلص");
  if (!res.ok) throw fail("APIFY_FAILED", `Apify ${res.status}: ${(await res.text().catch(() => "")).slice(0, 160)}`);
  const items = await res.json().catch(() => []);
  return Array.isArray(items) ? items : [];
}

// يمشي على كل القيم النصية بالنتيجة مع اسم الحقل اللي فيه.
function walk(o, fn, key = "", depth = 0) {
  if (depth > 7 || o == null) return;
  if (typeof o === "string") return fn(key, o);
  if (Array.isArray(o)) return o.forEach((x) => walk(x, fn, key, depth + 1));
  if (typeof o === "object") for (const k of Object.keys(o)) walk(o[k], fn, k, depth + 1);
}

const VIDEO_KEYS = ["hdUrl", "downloadAddr", "mediaUrls", "videoUrl", "video_url", "browser_native_hd_url", "playable_url_quality_hd", "sdUrl", "browser_native_sd_url", "playable_url", "videoFileUrl"];
export function findMedia(item) {
  const vids = [], images = [];
  walk(item, (k, v) => {
    if (!/^https?:\/\//.test(v)) return;
    const rank = VIDEO_KEYS.indexOf(k);
    if (rank >= 0) vids.push([rank, v]);
    else if (/\.mp4(\?|$)/.test(v)) vids.push([VIDEO_KEYS.length, v]);
  });
  const photos = [...(Array.isArray(item.media) ? item.media : []), ...(Array.isArray(item.slideshowImageLinks) ? item.slideshowImageLinks : [])];
  for (const m of photos) {
    if (!m || m.kind === "video" || m.hdUrl || m.sdUrl || /video/i.test(m.__typename || "")) continue;
    const u = str(m.downloadLink, m.tiktokLink, m.photo_image && m.photo_image.uri, m.image && m.image.uri, m.kind === "photo" ? m.url : "", m.thumbnail);
    if (/^https?:\/\//.test(u) && !images.includes(u)) images.push(u);
  }
  vids.sort((a, b) => a[0] - b[0]);
  return { videoUrl: vids.length ? vids[0][1] : null, images: images.slice(0, MAX_IMAGES), total: images.length };
}

export async function fetchTikTok(url) {
  // روابط المشاركة القصيرة (vm.tiktok.com) بتحوّل على الرابط الكامل.
  if (/\/\/(?:vm|vt)\.tiktok\.com|tiktok\.com\/t\//i.test(url)) {
    try { const r = await fetch(url, { redirect: "follow" }); if (r.url && /\/(?:video|photo)\//.test(r.url)) url = r.url.split("?")[0]; } catch {}
  }
  const items = await runActor(process.env.APIFY_TIKTOK_ACTOR || "clockworks~tiktok-video-scraper", {
    postURLs: [url], resultsPerPage: 1, scrapeRelatedVideos: false, shouldDownloadVideos: true, shouldDownloadCovers: false, shouldDownloadSlideshowImages: true,
  });
  const it = items.find((x) => x && (x.text != null || x.videoMeta) && !x.error);
  if (!it) throw fail("REEL_NOT_FOUND", str(items[0] && items[0].error, "ما رجع فيديو (خاص أو محذوف)"));
  return {
    ...findMedia(it),
    text: str(it.text),
    meta: { url: str(it.webVideoUrl, url), owner: str(it.authorMeta && it.authorMeta.name) || null, caption: str(it.text), likes: num(it.diggCount), comments: num(it.commentCount), plays: num(it.playCount), views: null, duration: num(it.videoMeta && it.videoMeta.duration), postedAt: it.createTimeISO || null, audio: null },
  };
}

export async function fetchFacebook(url) {
  const actors = (process.env.APIFY_FB_ACTOR || "calm_builder~facebook-posts-scraper,apify~facebook-posts-scraper").split(",").map((x) => x.trim()).filter(Boolean);
  const errors = [];
  for (const actor of actors) {
    let items;
    try { items = await runActor(actor, { startUrls: [{ url }], resultsLimit: 1 }); }
    catch (e) { if (e.code === "APIFY_QUOTA" || e.code === "NO_APIFY") throw e; errors.push(e.message); continue; }
    for (const raw of items) {
      const it = raw && raw.post && typeof raw.post === "object" ? { ...raw, ...raw.post } : raw;
      if (!it || it.error) { if (it && it.error) errors.push(String(it.errorDescription || it.error).slice(0, 120)); continue; }
      const m = findMedia(it);
      const text = str(it.text, it.message, it.caption);
      if (!text && !m.videoUrl && !m.images.length) continue;
      return {
        ...m, text,
        meta: { url: str(it.postUrl, it.url, url), owner: str(it.authorName, it.pageName, it.user && it.user.name) || null, caption: text, likes: num(it.reactions, it.likes), comments: num(it.commentCount, it.comments), plays: num(it.plays), views: num(it.views, it.viewsCount), duration: num(it.videoDurationSec), postedAt: str(it.publishedAt, it.time) || null, audio: null },
      };
    }
  }
  throw fail("REEL_NOT_FOUND", errors.length ? errors.join(" | ").slice(0, 300) : "ما رجع محتوى (المنشور خاص أو من جروب مسكّر)");
}

// منشور X من واجهة التضمين الرسمية. بترجع النص بس، بدون الفيديو أو الصور.
export async function fetchX(url) {
  const r = await fetch(`https://publish.twitter.com/oembed?omit_script=1&dnt=1&url=${encodeURIComponent(url.replace("//x.com", "//twitter.com"))}`);
  if (!r.ok) throw fail("PAGE_BLOCKED", `X ${r.status}`);
  const j = await r.json().catch(() => ({}));
  const p = (String(j.html || "").match(/<p[^>]*>([\s\S]*?)<\/p>/i) || [])[1] || "";
  return { html: p, owner: j.author_name || null };
}
