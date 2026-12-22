// اختبار محلي: D1 وهمي بالذاكرة + fetch وهمي. يتأكد من مسارات الخادم بدون شبكة.
import assert from "node:assert/strict";
globalThis.FixedLengthStream = class { constructor() { const t = new TransformStream(); this.readable = t.readable; this.writable = t.writable; } };

// قاعدة SQLite حقيقية بالذاكرة بنفس schema.sql، حتى تنفحص جمل SQL نفسها.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
db.exec("CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT, notion_url TEXT, sort INTEGER DEFAULT 1)");
db.exec("INSERT INTO projects (id, name, notion_url) VALUES ('nadi', 'مجتمع كلود على نادي', NULL), ('broasted', 'بروستد', 'https://app.notion.com/abc'), ('social', 'السوشيال ميديا', NULL), ('linkedin-course', 'دورة لينكدإن (طاقات)', NULL)");
let writes = 0;
const DB = {
  prepare(sql) {
    const st = { sql, args: [], bind(...a) { st.args = a; return st; },
      async all() { return { results: db.prepare(sql).all(...st.args) }; },
      async run() { writes++; const r = db.prepare(sql).run(...st.args); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; } };
    return st;
  },
  async batch(list) { return Promise.all(list.map((x) => x.run())); },
};
const rows = {
  has: (k) => !!db.prepare("SELECT 1 FROM kv WHERE key = ?").get(k),
  get: (k) => db.prepare("SELECT value FROM kv WHERE key = ?").get(k)?.value,
  set: (k, v) => db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, v),
  delete: (k) => Number(db.prepare("DELETE FROM kv WHERE key = ?").run(k).changes) > 0,
  keys: () => db.prepare("SELECT key FROM kv").all().map((r) => r.key),
};
const one = (sql, ...a) => db.prepare(sql).get(...a);
const share = (m) => JSON.parse(one("SELECT value FROM shares WHERE id = ?", m.reply_markup.inline_keyboard.flat()[0].callback_data.split(":")[2]).value);
const get = (k) => (rows.has(k) ? JSON.parse(rows.get(k)) : undefined);
const keys = (p) => [...rows.keys()].filter((k) => k.startsWith(p));

const sent = [], calls = [], docs = [], photos = [], marks = [], txts = [], prompts = [];
let gem = null, pages = {}, apify = {};
let hookInfo = { url: "https://mo.29nt2vnpm4.workers.dev/api/telegram", pending_update_count: 0 };
globalThis.fetch = async (url, init = {}) => {
  url = String(url); calls.push(url.replace(/bot[^/]+/, "botX").split("?")[0]);
  const J = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers });
  if (url.includes("api.telegram.org")) {
    if (url.endsWith("/sendMessage")) { sent.push(JSON.parse(init.body)); return J({ ok: true, result: { message_id: 1000 + sent.length } }); }
    if (url.endsWith("/sendPhoto")) { const b = JSON.parse(init.body); photos.push(b); return J({ ok: true, result: { message_id: 5000 + photos.length } }); }
    if (url.endsWith("/editMessageReplyMarkup")) { marks.push(JSON.parse(init.body)); return J({ ok: true }); }
    if (url.endsWith("/getFile")) return J({ ok: true, result: { file_path: "f/" + JSON.parse(init.body).file_id } });
    if (url.includes("/file/bot")) return new Response(new Uint8Array(2048), { headers: { "content-length": "2048" } });
    if (url.endsWith("/sendDocument") && init.body.get("document").name === "content.txt") { txts.push({ text: await init.body.get("document").text(), kb: init.body.get("reply_markup") }); return J({ ok: true }); }
    if (url.endsWith("/sendDocument")) { const f = init.body; docs.push({ chat: f.get("chat_id"), cap: f.get("caption"), json: JSON.parse(await f.get("document").text()), name: f.get("document").name }); return J({ ok: true }); }
    if (url.endsWith("/getWebhookInfo")) return J({ ok: true, result: hookInfo });
    return J({ ok: true });
  }
  if (url.includes("/routines/")) return J({ ok: true });
  if (url.includes("api.anthropic.com/v1/messages")) return J({ content: [{ type: "text", text: "وصل، mo شغّال عليها." }] });
  for (const a of Object.keys(apify)) if (url.includes(a)) { calls.at(-1); apify[a].input = JSON.parse(init.body); return J(apify[a].items); }
  if (pages[url]) return pages[url]();
  if (url.includes("api.apify.com")) return J([{ videoUrl: "https://cdn.example/v.mp4", url: "https://www.instagram.com/reel/abc/", ownerUsername: "someone", caption: "كابشن", likesCount: 10 }]);
  if (url.includes("cdn.example")) return new Response(new Uint8Array(2048), { headers: { "content-length": "2048", "content-type": "video/mp4" } });
  if (url.includes("/upload/v1beta/files")) return J({}, 200, { "x-goog-upload-url": "https://upload.example/u1" });
  if (url.includes("upload.example")) { const n = (await new Response(init.body).arrayBuffer()).byteLength; assert.equal(n, 2048, "video streamed whole"); return J({ file: { state: "ACTIVE", uri: "files/1", name: "files/1", mimeType: "video/mp4" } }); }
  if (url.includes(":generateContent")) { prompts.push(JSON.parse(init.body)); if (gem) { const r = gem(prompts.at(-1)); if (r) return J(r); } }
  if (url.includes(":generateContent")) return J({ candidates: [{ content: { parts: [{ text: "الخلاصة\nريل عن التسويق." }] } }] });
  if (init.method === "DELETE") return J({});
  throw new Error("unexpected fetch " + url);
};

const env = { DB, TELEGRAM_BOT_TOKEN: "123:TEST", ANTHROPIC_API_KEY: "k", GEMINI_API_KEY: "g", APIFY_TOKEN: "a", MO_FIRE_URL: "https://api.anthropic.com/v1/claude_code/routines/x/fire", MO_FIRE_TOKEN: "t" };
const { default: worker } = await import("../src/index.js");
const { webhookSecret } = await import("../src/telegram.js");
process.env.TELEGRAM_BOT_TOKEN = env.TELEGRAM_BOT_TOKEN;
const H = { "Content-Type": "application/json", "x-telegram-bot-api-secret-token": webhookSecret() };
const tgPost = (body, headers = H) => worker.fetch(new Request("https://mo.test/api/telegram", { method: "POST", headers, body: JSON.stringify(body) }), env, {});
const msg = (text, extra = {}) => ({ message: { message_id: 7, chat: { id: 55 }, from: { first_name: "Munib" }, text, ...extra } });

// 1) بدون السر: مرفوض
assert.equal((await tgPost(msg("hi"), { "Content-Type": "application/json" })).status, 401);
rows.set("backup", JSON.stringify({ ts: Date.now() }));
const gz = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Gaza", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
rows.set("sync", JSON.stringify({ date: gz(new Date()) }));
// 2) ربط المالك
await tgPost(msg("/start")); assert.equal(get("owner").chatId, 55);
// 3) شخص آخر: يتجاهله
const before = sent.length; await tgPost({ message: { chat: { id: 99 }, text: "مرحبا" } }); assert.equal(sent.length, before); assert.equal(keys("in_").length, 0);
// 4) رسالة نصية: وارد + تصحية + رد سريع
await tgPost(msg("ضيف مهمة: أراجع العرض بكرا")); assert.equal(keys("in_").length, 1); assert.ok(get("wake").ts); assert.ok(calls.some((u) => u.includes("/routines/"))); assert.equal(sent.at(-1).text, "وصل، mo شغّال عليها.");
{ const r = one("SELECT * FROM messages WHERE direction = 'in'"); assert.equal(r.kind, "task"); assert.equal(r.text, "ضيف مهمة: أراجع العرض بكرا"); assert.equal(r.quick, "وصل، mo شغّال عليها."); assert.equal(r.reply, null); const how = get(keys("in_")[0]).how; assert.match(how, new RegExp(`"ref": "m${r.id}"`)); assert.match(how, /broasted = بروستد/); assert.match(how, /INSERT INTO tasks/); }
// 5) المهمة الدورية خلال المهلة: ما بتصحّي مرة ثانية
let fires = calls.filter((u) => u.includes("/routines/")).length;
await worker.scheduled({}, env, {}); assert.equal(calls.filter((u) => u.includes("/routines/")).length, fires);
// 6) بعد المهلة والوارد لسا موجود: بتصحّي
rows.set("wake", JSON.stringify({ ts: Date.now() - 11 * 60 * 1000 })); await worker.scheduled({}, env, {}); assert.equal(calls.filter((u) => u.includes("/routines/")).length, fires + 1);
// 7) صادر من mo: المهمة الدورية بتسلّمه وبتحذفه
rows.delete(keys("in_")[0]); rows.set("out_1", JSON.stringify({ text: "خطة اليوم" })); await worker.scheduled({}, env, {}); assert.equal(sent.at(-1).text, "خطة اليوم"); assert.equal(keys("out_").length, 0);
// 8) رابط ريل: بنسأل أول، وما بينقرأ إشي قبل الضغطة
let s8; const say = (t) => ({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: t }] } }] });
const labels = (m) => m.reply_markup.inline_keyboard.flat().map((b) => b.text);
const btn = (m, act) => m.reply_markup.inline_keyboard.flat().find((b) => b.callback_data.startsWith(`sh:${act}:`)).callback_data;
const click = (m, act) => tgPost({ callback_query: { id: "c", data: btn(m, act), message: { message_id: 9, chat: { id: 55 } } } });
const tick = () => worker.scheduled({}, env, {});
const VIDEO = "===الكلام===\nأول جملة بالريل.\nثاني جملة.\n\n===النص على الشاشة===\nعنوان كبير\n\n===المشهد===\n[0:00] حديث للكاميرا.";
gem = (p) => { const t = p.contents[0].parts.at(-1).text; return /شاهد هذا الفيديو/.test(t) ? say(VIDEO) : /استخرج المعلومات/.test(t) ? say("الزبدة\nمعلومة.") : /حلّل هذا المحتوى/.test(t) ? say("الخلاصة\nريل عن التسويق.") : /صورة|صور بالترتيب/.test(t) ? say("===النص===\nنص الصورة\n===المشهد===\nأزرق") : null; };
const q0 = calls.length; await tgPost(msg("https://www.instagram.com/reel/abc123/?igsh=x"));
const m8 = sent.at(-1); assert.match(m8.text, /إنستغرام.*شو بدك/); assert.deepEqual(labels(m8), ["📋 انسخ المحتوى كما هو", "♻️ اعملو بنفس الفكرة", "🔎 استخرج منو المعلومات", "🧠 فكرة بتعلم منها mo", "📊 تحليل كامل", "🗑️ تجاهل"]);
assert.equal(keys("job_").length, 0); assert.ok(!calls.slice(q0).some((u) => /apify|generateContent/.test(u)), "ما في قراءة قبل الاختيار");
assert.ok(m8.reply_markup.inline_keyboard.flat().every((b) => Buffer.byteLength(b.callback_data) <= 64));
await click(m8, "copy"); assert.equal(keys("job_").length, 1); await tick(); assert.equal(keys("job_").length, 0);
let r8 = sent.at(-1); assert.match(r8.text, /أول جملة بالريل\.\nثاني جملة\./); assert.match(r8.text, /عنوان كبير/); assert.match(r8.text, /الكابشن\nكابشن/); assert.ok(!/حديث للكاميرا/.test(r8.text), "الوصف مش من ضمن النسخ"); assert.ok(!labels(r8).includes("📋 انسخ المحتوى كما هو"));
// 8ب) خيار ثاني على نفس الريل: بدون سحب ثاني
let q1 = calls.length; await click(r8, "info"); await tick(); assert.match(sent.at(-1).text, /الزبدة/); assert.ok(!calls.slice(q1).some((u) => u.includes("apify")), "المحتوى محفوظ");
// 9) بنفس الفكرة / يتعلم: بيروح لـ mo والمحتوى مسيّج
await click(sent.at(-1), "same"); await tick(); const i9 = get(keys("in_")[0]); assert.match(i9.text, /^منيب اختار لهذا الريل: «اعملو بنفس الفكرة»/); assert.match(i9.text, /سكربت ريل/); assert.match(i9.text, /<<<المحتوى[\s\S]*أول جملة بالريل[\s\S]*المحتوى>>>$/); assert.match(sent.at(-1).text, /mo بيكتبه بصوتك/); rows.delete(keys("in_")[0]);
await click(sent.at(-1), "learn"); await tick(); assert.match(get(keys("in_")[0]).text, /^منيب اختار لهذا الريل: «معلومة يتعلمها mo»[\s\S]*mo\/معرفة/); rows.delete(keys("in_")[0]);
await click(sent.at(-1), "full"); await tick(); assert.match(sent.at(-1).text, /الخلاصة/); assert.ok(labels(sent.at(-1)).includes("💼 فكرة منشور"));
await tgPost({ callback_query: { id: "c1", data: "reel:post", message: { message_id: 9, chat: { id: 55 }, text: sent.at(-1).text } } }); assert.match(get(keys("in_")[0]).text, /فكرة منشور/); rows.delete(keys("in_")[0]);
// 10) فيسبوك وتيك توك
apify["facebook-posts-scraper"] = { items: [{ postUrl: "https://facebook.com/p/1", authorName: "صفحة", text: "نص منشور فيسبوك", reactions: 5, media: [] }] };
await tgPost(msg("https://www.facebook.com/share/p/1abc/")); assert.match(sent.at(-1).text, /فيسبوك/); await click(sent.at(-1), "copy"); await tick(); assert.match(sent.at(-1).text, /^نص منشور فيسبوك/); assert.equal(apify["facebook-posts-scraper"].input.startUrls[0].url, "https://www.facebook.com/share/p/1abc/");
apify["facebook-posts-scraper"].items = [{ postUrl: "https://facebook.com/r/1", text: "كابشن فيس", media: [{ kind: "video", hdUrl: "https://cdn.example/hd.mp4", sdUrl: "https://cdn.example/sd.mp4", thumbnailUrl: "https://cdn.example/t.jpg" }] }];
q1 = calls.length; await tgPost(msg("https://fb.watch/xyz")); await click(sent.at(-1), "copy"); await tick(); assert.match(sent.at(-1).text, /أول جملة/); assert.ok(calls.slice(q1).includes("https://cdn.example/hd.mp4"));
apify["tiktok-video-scraper"] = { items: [{ text: "تيك", authorMeta: { name: "a" }, webVideoUrl: "https://www.tiktok.com/@a/video/1", videoMeta: { duration: 9, downloadAddr: "https://cdn.example/tt.mp4" }, mediaUrls: [] }] };
await tgPost(msg("https://www.tiktok.com/@a/video/1")); await click(sent.at(-1), "copy"); await tick(); assert.match(sent.at(-1).text, /أول جملة/);
// 10ب) مقال: النص حرفي من الصفحة، والطويل بملف
const P = "هاي فقرة من المقال فيها كلام كافي حتى تنحسب &quot;نص&quot; حقيقي.";
const html = (n) => `<html><head><title>x</title><meta property="og:title" content="عنوان المقال"><script>var a="<p>لا</p>"</script></head><body><nav><li><a href="/">رابط قائمة طويل كفاية حتى ينشاف</a></li></nav><article><h2>عنوان فرعي</h2>${Array.from({ length: n }, (_, i) => `<p>${i} ${P}</p>`).join("")}</article><footer><p>حقوق النشر محفوظة</p></footer></body></html>`;
pages["https://news.example/a"] = () => new Response(html(12), { headers: { "content-type": "text/html; charset=utf-8" } });
await tgPost(msg("https://news.example/a")); assert.match(sent.at(-1).text, /news\.example/); await click(sent.at(-1), "copy"); await tick();
assert.match(sent.at(-1).text, /^عنوان المقال\n\nعنوان فرعي\n\n0 هاي فقرة/); assert.match(sent.at(-1).text, /"نص" حقيقي/); assert.ok(!/حقوق النشر|رابط قائمة|لا</.test(sent.at(-1).text));
pages["https://news.example/long"] = () => new Response(html(300), { headers: { "content-type": "text/html" } });
await tgPost(msg("https://news.example/long")); await click(sent.at(-1), "copy"); await tick(); assert.equal(txts.length, 1); assert.match(txts[0].text, /299 هاي فقرة/); assert.match(txts[0].kb, /sh:info/);
// 10ج) موقع مسكّر: Gemini بيفتحه، وإذا ما قدر بنحكي بصراحة والأزرار بتضل
pages["https://blocked.example/a"] = () => new Response("no", { status: 403 });
const g0 = gem; gem = (p) => (p.tools ? { candidates: [{ content: { parts: [{ text: "عنوان\n" + "نص المقال من Google ".repeat(20) }] }, urlContextMetadata: { urlMetadata: [{ urlRetrievalStatus: "URL_RETRIEVAL_STATUS_SUCCESS" }] } }] } : g0(p));
await tgPost(msg("https://blocked.example/a")); await click(sent.at(-1), "copy"); await tick(); assert.match(sent.at(-1).text, /عن طريق Google/);
gem = (p) => (p.tools ? { candidates: [{ content: { parts: [{ text: "نص مخترع ".repeat(60) }] }, urlContextMetadata: { urlMetadata: [{ urlRetrievalStatus: "URL_RETRIEVAL_STATUS_ERROR" }] } }] } : g0(p));
await tgPost(msg("https://blocked.example/a")); await click(sent.at(-1), "info"); await tick(); assert.match(sent.at(-1).text, /^ما قدرت أقرأ الصفحة/); assert.ok(labels(sent.at(-1)).length === 6);
await tgPost(msg("نص ملصوق من المنشور", { reply_to_message: { message_id: 1, text: sent.at(-1).text } })); assert.match(sent.at(-1).text, /وصل النص/); await click(sent.at(-1), "copy"); await tick(); assert.equal(sent.at(-1).text, "نص ملصوق من المنشور"); gem = g0;
// 10د) صورة، ألبوم (سؤال واحد)، ورسالة محوّلة
await tgPost({ message: { message_id: 20, chat: { id: 55 }, photo: [{ file_id: "small" }, { file_id: "big", file_size: 9 }] } }); assert.match(sent.at(-1).text, /وصلت الصورة/); await click(sent.at(-1), "copy"); await tick(); assert.match(sent.at(-1).text, /نص الصورة/); assert.ok(calls.some((u) => u.endsWith("/f/big")));
s8 = sent.length; for (const i of [30, 31, 32]) await tgPost({ message: { message_id: i, media_group_id: "777", chat: { id: 55 }, photo: [{ file_id: "p" + i }] } }); assert.equal(sent.length, s8 + 1); await click(sent.at(-1), "copy"); await tick(); assert.ok(["p30", "p31", "p32"].every((x) => calls.some((u) => u.endsWith("/f/" + x)))); assert.match(sent.at(-1).text, /الشرائح/);
await tgPost(msg("نص محوّل من محادثة ثانية", { forward_origin: { type: "user" } })); assert.match(sent.at(-1).text, /وصل النص/);
// 10هـ) طلب جواه رابط بيروح لـ mo دغري، ورابط معه كلام إله زر «طلب»
await tgPost(msg("ضيف مهمة: أراجع https://news.example/a")); assert.equal(keys("in_").length, 1); rows.delete(keys("in_")[0]);
await tgPost(msg("شو رأيك بهاد العرض؟ https://news.example/a")); assert.ok(labels(sent.at(-1)).includes("💬 هاد طلب، نفّذ اللي كتبته")); await click(sent.at(-1), "ask"); assert.equal(get(keys("in_")[0]).text, "شو رأيك بهاد العرض؟ https://news.example/a"); assert.equal(sent.at(-1).text, "وصل، mo شغّال عليها.");
// 10و-٢) قراءة علقت: بتنعاد مرة، وبعدها رسالة صريحة
await tgPost(msg("https://news.example/a")); await click(sent.at(-1), "copy"); let jk = keys("job_")[0], jv = get(jk); rows.delete(jk);
rows.set("busy_x", JSON.stringify({ ...jv, started: Date.now() - 60 * 1000, tries: 1 })); s8 = sent.length; await tick(); assert.equal(sent.length, s8, "لسا شغّالة: ما بنلمسها");
rows.set("busy_x", JSON.stringify({ ...jv, started: Date.now() - 7 * 60 * 1000, tries: 1 })); await tick(); assert.match(sent.at(-1).text, /عنوان المقال/); assert.equal(keys("busy_").length, 0);
rows.set("busy_x", JSON.stringify({ ...jv, started: Date.now() - 7 * 60 * 1000, tries: 2 })); await tick(); assert.match(sent.at(-1).text, /جرّبت أقرأه مرتين/); assert.equal(keys("busy_").length + keys("job_").length, 0);
// 10و-٣) صفحة وسومها مش مسكّرة: بتخلص بسرعة، ونص بقلب div بينقرأ
{ const { parseArticle } = await import("../src/reel/article.js"); let t = performance.now(); parseArticle("<body>" + "<p>كلام <li>بند ".repeat(60000) + "</body>", "https://a.b"); t = performance.now() - t; assert.ok(t < 1500, "بطيء: " + t);
  const d = parseArticle(`<body><div class="menu"><a href="/1">خبر أول طويل من القائمة الجانبية للموقع هون</a> <a href="/2">خبر ثاني طويل من القائمة الجانبية للموقع هون</a></div><div id="art">${"جملة من المقال الحقيقي. ".repeat(12)}<br><br>${"فقرة ثانية من المقال. ".repeat(12)}</div></body>`, "https://a.b"); assert.match(d.text, /^جملة من المقال/); assert.match(d.text, /فقرة ثانية/); assert.ok(!/القائمة الجانبية/.test(d.text)); }
{ const { parseArticle } = await import("../src/reel/article.js"); assert.equal(parseArticle('<meta property="og:description" content="نص المنشور كامل\u200f| \u200f١١٧\u200f تعليقات على LinkedIn">', "https://www.linkedin.com/posts/x").snippet, "نص المنشور كامل"); }
// 10و) غريب بيضغط: ما بيصير إشي
s8 = keys("job_").length; await tgPost(msg("https://news.example/a")); await tgPost({ callback_query: { id: "c", data: btn(sent.at(-1), "copy"), message: { message_id: 9, chat: { id: 99 } } } }); assert.equal(keys("job_").length, s8);
const { platform } = await import("../src/reel/capture.js"); for (const [u, p] of [["https://about.fb.com/news/x", "web"], ["https://m.facebook.com/story.php?id=1", "facebook"], ["https://ar-ar.facebook.com/x/posts/1", "facebook"], ["https://vm.tiktok.com/Z1/", "tiktok"], ["https://www.youtube.com/watch?app=desktop&v=abc", "youtube"], ["https://www.youtube.com/@munib", "web"], ["https://www.instagram.com/munib/", "web"], ["https://mobile.twitter.com/a/status/1", "x"]]) assert.equal(platform(u), p, u);
gem = null;
// 11) /status و /today
rows.set("state", JSON.stringify({ now: "", next: "أ", today: [{ title: "أ", done: false }, { title: "ب", done: true }], asks: [], updated: "07:50" }));
await tgPost(msg("/status")); assert.match(sent.at(-1).text, /1 من 2 مهام/); await tgPost(msg("/today")); assert.match(sent.at(-1).text, /⬜ أ/);
// 12) واجهات بالمفتاح
rows.set("cfg", JSON.stringify({ key: "K123" })); const k = "K123";
assert.equal((await worker.fetch(new Request("https://mo.test/api/state"), env, {})).status, 401);
const st = await (await worker.fetch(new Request(`https://mo.test/api/state?k=${k}`), env, {})).json(); assert.equal(st.state.today.length, 2);
const tk = await (await worker.fetch(new Request(`https://mo.test/api/task?k=${k}`, { method: "POST", body: JSON.stringify({ titles: ["أ"] }) }), env, {})).json(); assert.ok(tk.ok); assert.equal(get("state").today[0].done, true);
const hl = await (await worker.fetch(new Request("https://mo.test/api/health"), env, {})).json(); assert.ok(hl.ok && hl.db && hl.owner && hl.env.MO_FIRE_TOKEN);
const fl = await (await worker.fetch(new Request("https://mo.test/api/flush"), env, {})).json(); assert.ok(fl.ok);
const su = await (await worker.fetch(new Request("https://mo.test/api/setup"), env, {})).json(); assert.ok(su.ok);
const o = await (await worker.fetch(new Request(`https://mo.test/api/out?k=${k}&text=${encodeURIComponent("☀️ خطة اليوم")}`), env, {})).json(); assert.ok(o.sent); assert.equal(sent.at(-1).text, "☀️ خطة اليوم");
assert.equal((await worker.fetch(new Request("https://mo.test/api/out?k=bad&text=x"), env, {})).status, 401);
const n0 = keys("in_").length; const i = await (await worker.fetch(new Request(`https://mo.test/api/in?k=${k}&text=${encodeURIComponent("احفظ الخطة")}`), env, {})).json(); assert.ok(i.ok && i.woke); assert.equal(keys("in_").length, n0 + 1);
// 13) الحارس
const wd = () => worker.scheduled({ watchdog: true }, env, {});
for (const x of keys("in_")) rows.delete(x);
const gazaDate = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Gaza", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const beatToday = () => { for (const k of ["morning", "beat_mail", "beat_community", "beat_news"]) rows.set(k, JSON.stringify({ date: gazaDate(new Date()), ts: Date.now() })); };
beatToday();
let s0 = sent.length; await wd(); assert.equal(sent.length, s0, "كله تمام: ما في تنبيه");
rows.set("in_old", JSON.stringify({ type: "msg", text: "قديم", ts: Date.now() - 40 * 60 * 1000 }));
rows.set("wake", JSON.stringify({ ts: Date.now() }));
await wd(); assert.match(sent.at(-1).text, /تنبيه من حارس mo[\s\S]*مستني من أكثر من نص ساعة/); assert.equal(get("alert").sig, "inbox");
s0 = sent.length; await wd(); assert.equal(sent.length, s0, "نفس التنبيه ما بيتكرر");
rows.delete("in_old"); await wd(); assert.match(sent.at(-1).text, /رجعت الأمور تمام/); assert.equal(get("alert"), undefined);
hookInfo = { url: "https://old.example/api/telegram" }; const c0 = calls.length;
await wd(); assert.ok(calls.slice(c0).some((u) => u.endsWith("/setWebhook")), "رجّع الربط لحاله"); assert.match(sent.at(-1).text, /رجّعته لحالي/);
hookInfo = { url: "https://mo.29nt2vnpm4.workers.dev/api/telegram", last_error_date: Math.floor(Date.now() / 1000) - 60, last_error_message: "Wrong response" };
await wd(); assert.match(sent.at(-1).text, /مش عم يقدر يوصّلني/);
hookInfo = { url: "https://mo.29nt2vnpm4.workers.dev/api/telegram" };
// 13ب) خطة الصبح: الساعة ٩ بتوقيت غزة بيوم ما فيه علامة morning بينبّه، وقبل ٨:٣٠ لا
rows.delete("alert");
const nine = Date.parse("2030-01-15T07:00:00Z"); // ٩ الصبح بغزة (شتاء +٢)
s0 = sent.length; await worker.scheduled({ watchdog: true, now: Date.parse("2030-01-15T06:00:00Z") }, env, {}); assert.equal(sent.length, s0, "قبل ٨:٣٠ ما في تنبيه");
await worker.scheduled({ watchdog: true, now: nine }, env, {}); assert.match(sent.at(-1).text, /خطة الصبح ما وصلت/); assert.equal(get("alert").sig, "morning");
rows.set("morning", JSON.stringify({ date: "2030-01-15", ts: nine }));
await worker.scheduled({ watchdog: true, now: nine + 60000 }, env, {}); assert.match(sent.at(-1).text, /رجعت الأمور تمام/);
// 13ج) بعد الساعة ١ التنبيه بينتهي بدون «تمام» إذا الخطة لسا ما وصلت
rows.delete("morning"); rows.delete("alert"); rows.set("beat_mail", JSON.stringify({ date: "2030-01-15" })); rows.set("beat_news", JSON.stringify({ date: "2030-01-15" }));
await worker.scheduled({ watchdog: true, now: nine }, env, {}); assert.equal(get("alert").sig, "morning");
s0 = sent.length; await worker.scheduled({ watchdog: true, now: Date.parse("2030-01-15T11:30:00Z") }, env, {});
assert.equal(sent.length, s0, "انتهاء التنبيه مش حل"); assert.equal(get("alert"), undefined);
beatToday();
// 13د) التذكيرات المؤقتة
const T = Date.now();
rows.set("rem_a", JSON.stringify({ at: T + 60000, text: "⏰ بعد ١٥ دقيقة: اجتماع" }));
rows.set("rem_old", JSON.stringify({ at: T - 3 * 3600000, text: "قديم" }));
s0 = sent.length; await worker.scheduled({ now: T }, env, {}); assert.equal(sent.length, s0, "مش وقته"); assert.ok(get("rem_a")); assert.equal(get("rem_old"), undefined, "القديم انحذف بدون إرسال");
await worker.scheduled({ now: T + 61000 }, env, {}); assert.equal(sent.at(-1).text, "⏰ بعد ١٥ دقيقة: اجتماع"); assert.equal(get("rem_a"), undefined);
// 13هـ) نبض الإيميلات والخميس (15 يناير 2030 ثلاثاء، 17 خميس)
rows.delete("alert"); rows.set("morning", JSON.stringify({ date: "2030-01-15" }));
await worker.scheduled({ watchdog: true, now: Date.parse("2030-01-15T09:00:00Z") }, env, {}); assert.match(sent.at(-1).text, /فرز الإيميلات ما اشتغل/); assert.equal(get("alert").sig, "mail");
rows.set("beat_mail", JSON.stringify({ date: "2030-01-15" }));
await worker.scheduled({ watchdog: true, now: Date.parse("2030-01-15T09:15:00Z") }, env, {}); assert.match(sent.at(-1).text, /رجعت الأمور تمام/);
rows.set("morning", JSON.stringify({ date: "2030-01-17" })); rows.set("beat_mail", JSON.stringify({ date: "2030-01-17" }));
await worker.scheduled({ watchdog: true, now: Date.parse("2030-01-17T09:30:00Z") }, env, {}); assert.match(sent.at(-1).text, /تذكيرات لقاء المجتمع ما انجدولت/); assert.equal(get("alert").sig, "community");
rows.delete("alert"); beatToday();
// 13و) أخبار نادي: إرسال البطاقة والنص بأزرار، موافقة، تعديل بالرد، تجاهل
rows.set("news_2030-01-15-01", JSON.stringify({ id: "2030-01-15-01", title: "خبر تجريبي", card: "https://mo.test/cards/x.jpg", post: "نص المنشور", postTitle: "عنوان", source: "claude.com", status: "pending" }));
rows.set("news_2030-01-15-02", JSON.stringify({ id: "2030-01-15-02", title: "خبر ثاني", card: "", post: "نص", status: "pending" }));
rows.set("out_9000000000001", JSON.stringify({ news: "2030-01-15-01" }));
rows.set("out_9000000000002", JSON.stringify({ news: "2030-01-15-02" }));
await worker.scheduled({}, env, {});
assert.equal(photos.at(-1).photo, "https://mo.test/cards/x.jpg"); assert.match(photos.at(-1).caption, /خبر تجريبي/);
const nm = sent.at(-2); assert.match(nm.text, /نص المنشور/); assert.equal(nm.reply_markup.inline_keyboard[0][0].callback_data, "nw:ok:2030-01-15-01");
const n1 = get("news_2030-01-15-01"); assert.equal(n1.msgs.length, 2);
const cb = (data, mid) => tgPost({ callback_query: { id: "c" + data, data, message: { message_id: mid, chat: { id: 55 }, text: "x" } } });
await cb("nw:ok:2030-01-15-01", n1.msgs[1]); assert.equal(get("news_2030-01-15-01").status, "approved"); assert.match(marks.at(-1).reply_markup.inline_keyboard[0][0].text, /موافَق/);
assert.equal(keys("in_").length, 0, "الموافقة ما بتصحّي mo العام");
const n2 = get("news_2030-01-15-02"); assert.equal(n2.msgs.length, 1, "بدون بطاقة: رسالة نص وحدة");
await cb("nw:edit:2030-01-15-02", n2.msgs[0]); assert.equal(get("news_2030-01-15-02").status, "edit_wait");
await tgPost(msg("خلي العنوان أقصر", { message_id: 77, reply_to_message: { message_id: n2.msgs[0] } }));
const e2 = get("news_2030-01-15-02"); assert.equal(e2.status, "edit"); assert.equal(e2.notes[0].text, "خلي العنوان أقصر"); assert.equal(keys("in_").length, 0, "التعديل ما بيروح للوارد العام");
await cb("nw:no:2030-01-15-02", n2.msgs[0]); assert.equal(get("news_2030-01-15-02").status, "rejected");
rows.set("news_2030-01-15-01", JSON.stringify({ ...get("news_2030-01-15-01"), status: "published" }));
await cb("nw:no:2030-01-15-01", n1.msgs[1]); assert.equal(get("news_2030-01-15-01").status, "published", "المنشور ما بيتغيّر");
await tgPost(msg("/news")); assert.match(sent.at(-1).text, /ما في أخبار مستنية/);
for (const k of keys("news_")) rows.delete(k);

// 14) النسخة الاحتياطية
const d0 = docs.length; await worker.scheduled({}, env, {}); assert.equal(docs.length, d0, "مش قبل أسبوع");
await worker.scheduled({ backup: true }, env, {}); const bk = docs.at(-1);
assert.equal(bk.chat, "55"); assert.match(bk.name, /^mo-backup-\d{4}-\d\d-\d\d\.json$/); assert.ok(bk.json.rows.some((r) => r.key === "owner")); assert.match(bk.cap, /نسخة mo الاحتياطية/);
// 15) سجل «الوارد»
{
  db.exec("DELETE FROM messages; DELETE FROM shares");
  for (const x of [...keys("in_"), ...keys("out_"), ...keys("job_")]) rows.delete(x);
  gem = g0;
  // طلب ورده بالمرجع، والمشروع من الكلام
  await tgPost(msg("شو وضع بروستد؟")); const r1 = one("SELECT * FROM messages ORDER BY id DESC"); assert.equal(r1.kind, "question"); assert.equal(r1.project_id, "broasted");
  rows.set("out_a", JSON.stringify({ text: "عليك المنيو.", ref: "m" + r1.id })); rows.set("out_b", JSON.stringify({ text: "☀️ خطة اليوم: ٣ مهام" })); await tick();
  assert.equal(one("SELECT reply FROM messages WHERE id = ?", r1.id).reply, "عليك المنيو."); assert.equal(one("SELECT kind FROM messages WHERE direction = 'out'").kind, "plan");
  // نسي المرجع والطلب المفتوح واحد: بينربط. إذا اثنين: بيتسجل لحاله
  await tgPost(msg("اكتبلي منشور لينكدإن")); const r2 = one("SELECT * FROM messages WHERE direction = 'in' ORDER BY id DESC"); assert.equal(r2.project_id, "social"); rows.set("out_c", JSON.stringify({ text: "هاي المسودة." })); await tick(); assert.equal(one("SELECT reply FROM messages WHERE id = ?", r2.id).reply, "هاي المسودة.");
  await tgPost(msg("سؤال أول؟")); await tgPost(msg("سؤال ثاني؟")); rows.set("out_d", JSON.stringify({ text: "رد مش معروف لمين" })); await tick(); assert.equal(one("SELECT COUNT(*) n FROM messages WHERE direction = 'in' AND reply IS NULL").n, 2); assert.equal(one("SELECT text FROM messages WHERE direction = 'out' ORDER BY id DESC").text, "رد مش معروف لمين");
  db.exec("DELETE FROM messages");
  // محتوى: القسم، العنوان، النتيجة، وانتظار mo
  await tgPost(msg("للمجتمع https://www.facebook.com/reel/123/")); const m15 = sent.at(-1); let s15 = share(m15); assert.equal(s15.cat, "video"); assert.equal(s15.project_id, "nadi"); assert.equal(s15.title, "للمجتمع");
  await click(m15, "info"); await tick(); s15 = share(m15); assert.equal(s15.title, "كابشن فيس"); assert.match(s15.results.info.text, /الزبدة/); assert.deepEqual(s15.done, ["info"]);
  await click(sent.at(-1), "same"); await tick(); const id15 = btn(m15, "copy").split(":")[2]; assert.ok(share(m15).waits.same); const in15 = keys("in_").map(get).find((x) => /نفس الفكرة/.test(x.text)); assert.match(in15.how, new RegExp(`"ref": "s:${id15}:same"`));
  rows.set("out_e", JSON.stringify({ text: "هوك: ...", ref: `s:${id15}:same` })); await tick(); s15 = share(m15); assert.equal(s15.results.same.text, "هوك: ..."); assert.deepEqual(s15.waits, {}); assert.match(s15.results.info.text, /الزبدة/);
  // خيار من تطبيق الماك: نفس طابور job_
  rows.set("job_app1", JSON.stringify({ share: id15, action: "copy", chatId: 55, via: "app", ts: Date.now() })); await tick(); assert.match(sent.at(-1).text, /أول جملة/); assert.ok(share(m15).results.copy.at);
  // خطأ بينحفظ وبيختفي لما تزبط، والتجاهل بيخفي
  gem = (p) => (p.tools ? {} : g0(p)); await tgPost(msg("https://blocked.example/a")); const m16 = sent.at(-1); await click(m16, "copy"); await tick(); assert.match(share(m16).error, /ما قدرت أقرأ الصفحة/);
  pages["https://blocked.example/a"] = () => new Response(html(12), { headers: { "content-type": "text/html" } }); await click(m16, "copy"); await tick(); assert.equal(share(m16).error, undefined); assert.equal(share(m16).title, "عنوان المقال"); assert.equal(share(m16).cat, "post");
  await tgPost(msg("https://news.example/a")); await click(sent.at(-1), "skip"); assert.equal(share(sent.at(-1)).skipped, true);
  // مزامنة المهام: مرة باليوم مع أول تصحية
  for (const x of keys("in_")) rows.delete(x); rows.delete("sync"); rows.set("in_x", JSON.stringify({ type: "msg", text: "احفظ خطة اليوم", ts: Date.now() })); rows.set("wake", JSON.stringify({ ts: 0 })); await tick();
  const h15 = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Gaza", hour: "2-digit", hour12: false }).format(new Date())); if (h15 >= 7) { assert.match(get("in_sync").text, /مزامنة المهام/); assert.match(get("in_sync").text, /abc = broasted/); rows.delete("in_sync"); rows.set("wake", JSON.stringify({ ts: 0 })); await tick(); assert.equal(get("in_sync"), undefined, "مرة وحدة باليوم"); }
  // طلب من تطبيق الماك: بيتسجّل وبياخد التعليمات وبيصحّي mo فوراً حتى لو صحي قبل دقيقة
  for (const x of keys("in_")) rows.delete(x); rows.set("wake", JSON.stringify({ ts: Date.now() - 60000 })); rows.set("in_app", JSON.stringify({ type: "msg", adopt: true, text: "عدّل المسودة: خفف الهوك", project_id: "broasted", ts: Date.now(), via: "mo-app" })); await tick();
  { const v = get("in_app"), r = one("SELECT * FROM messages ORDER BY id DESC LIMIT 1"); assert.equal(v.adopt, undefined); assert.equal(v.chatId, get("owner").chatId); assert.match(v.how, new RegExp(`"ref": "m${r.id}"`)); assert.match(v.how, /INSERT INTO library/); assert.equal(r.text, "عدّل المسودة: خفف الهوك"); assert.equal(r.project_id, "broasted"); assert.ok(Date.now() - get("wake").ts < 5000); }
  assert.equal(one("SELECT COUNT(*) n FROM library").n, 42, "المكتبة نزلت مرة وحدة");
}
console.log("كل الاختبارات نجحت ·", writes, "كتابة بالمخزن خلال الاختبار");
