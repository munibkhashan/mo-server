// جلب الريل من إنستغرام عبر Apify (الأكتور الرسمي apify/instagram-reel-scraper).
// الرابط المباشر للريل يوضع في حقل username حسب مخطط الأكتور.

const ACTOR = process.env.APIFY_ACTOR || 'apify~instagram-reel-scraper';
const MAX_VIDEO_BYTES = 150 * 1024 * 1024;

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

export async function fetchReel(url) {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw fail('NO_APIFY', 'APIFY_TOKEN غير موجود');

  const endpoint =
    `https://api.apify.com/v2/acts/${ACTOR}/run-sync-get-dataset-items` +
    `?token=${encodeURIComponent(token)}&timeout=150&format=json`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: [url], resultsLimit: 1 }),
  });

  if (res.status === 402 || res.status === 403) {
    throw fail('APIFY_QUOTA', 'رصيد Apify الشهري خلص أو الحساب موقوف');
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw fail('APIFY_FAILED', `Apify ${res.status}: ${text.slice(0, 200)}`);
  }

  const items = await res.json().catch(() => []);
  const item = Array.isArray(items) ? items.find((x) => x && x.videoUrl) : null;
  if (!item) {
    const reason = Array.isArray(items) && items[0] && (items[0].error || items[0].errorDescription);
    throw fail('REEL_NOT_FOUND', reason || 'ما رجع فيديو (الريل خاص أو محذوف أو الرابط مش ريل)');
  }

  return {
    videoUrl: item.videoUrl,
    meta: {
      url: item.url || url,
      owner: item.ownerUsername || null,
      ownerName: item.ownerFullName || null,
      caption: item.caption || '',
      likes: num(item.likesCount),
      comments: num(item.commentsCount),
      plays: num(item.videoPlayCount),
      views: num(item.videoViewCount),
      duration: typeof item.videoDuration === 'number' ? Math.round(item.videoDuration) : null,
      postedAt: item.timestamp || null,
      audio: item.musicInfo
        ? {
            song: item.musicInfo.song_name || null,
            artist: item.musicInfo.artist_name || null,
            original: !!item.musicInfo.uses_original_audio,
          }
        : null,
    },
  };
}

// إنستغرام يرجع -1 لما يكون العدد مخفي.
function num(v) {
  return typeof v === 'number' && v >= 0 ? v : null;
}

export async function downloadVideo(videoUrl) {
  const res = await fetch(videoUrl);
  if (!res.ok) throw fail('VIDEO_DOWNLOAD_FAILED', `تنزيل الفيديو فشل: ${res.status}`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_VIDEO_BYTES) throw fail('VIDEO_TOO_BIG', 'الفيديو أكبر من الحد');
  if (len > 0 && res.body) return { stream: res.body, length: len };
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > MAX_VIDEO_BYTES) throw fail('VIDEO_TOO_BIG', 'الفيديو أكبر من الحد');
  return buf;
}
