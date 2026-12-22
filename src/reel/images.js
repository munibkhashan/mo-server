// منشورات إنستغرام اللي مش ريل: صورة أو كاروسيل. هون بس الجلب، والقراءة في src/capture.js.

const MAX_IMAGES = 8; // each slide costs two outgoing requests, and a run is capped at 50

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
