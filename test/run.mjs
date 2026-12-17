// اختبار محلي: D1 وهمي بالذاكرة + fetch وهمي. يتأكد من مسارات الخادم بدون شبكة.
import assert from "node:assert/strict";
globalThis.FixedLengthStream = class { constructor() { const t = new TransformStream(); this.readable = t.readable; this.writable = t.writable; } };

const rows = new Map();
let writes = 0;
const DB = {
  prepare(sql) {
    const st = { sql, args: [], bind(...a) { st.args = a; return st; },
      async all() { return { results: [...rows].map(([key, value]) => ({ key, value })) }; },
      async run() { return exec(st); } };
    return st;
  },
  async batch(list) { return list.map(exec); },
};
function exec(st) {
  writes++;
  if (st.sql.startsWith("DELETE")) { const had = rows.delete(st.args[0]); return { meta: { changes: had ? 1 : 0 } }; }
  rows.set(st.args[0], st.args[1]); return { meta: { changes: 1 } };
}
const get = (k) => (rows.has(k) ? JSON.parse(rows.get(k)) : undefined);
const keys = (p) => [...rows.keys()].filter((k) => k.startsWith(p));

const sent = [], calls = [], docs = [], photos = [], marks = [];
let hookInfo = { url: "https://mo.29nt2vnpm4.workers.dev/api/telegram", pending_update_count: 0 };
globalThis.fetch = async (url, init = {}) => {
  url = String(url); calls.push(url.replace(/bot[^/]+/, "botX").split("?")[0]);
  const J = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers });
  if (url.includes("api.telegram.org")) {
    if (url.endsWith("/sendMessage")) { sent.push(JSON.parse(init.body)); return J({ ok: true, result: { message_id: 1000 + sent.length } }); }
    if (url.endsWith("/sendPhoto")) { const b = JSON.parse(init.body); photos.push(b); return J({ ok: true, result: { message_id: 5000 + photos.length } }); }
    if (url.endsWith("/editMessageReplyMarkup")) { marks.push(JSON.parse(init.body)); return J({ ok: true }); }
    if (url.endsWith("/sendDocument")) { const f = init.body; docs.push({ chat: f.get("chat_id"), cap: f.get("caption"), json: JSON.parse(await f.get("document").text()), name: f.get("document").name }); return J({ ok: true }); }
    if (url.endsWith("/getWebhookInfo")) return J({ ok: true, result: hookInfo });
    return J({ ok: true });
  }
  if (url.includes("/routines/")) return J({ ok: true });
  if (url.includes("api.anthropic.com/v1/messages")) return J({ content: [{ type: "text", text: "وصل، mo شغّال عليها." }] });
  if (url.includes("api.apify.com")) return J([{ videoUrl: "https://cdn.example/v.mp4", url: "https://www.instagram.com/reel/abc/", ownerUsername: "someone", caption: "كابشن", likesCount: 10 }]);
  if (url.includes("cdn.example")) return new Response(new Uint8Array(2048), { headers: { "content-length": "2048", "content-type": "video/mp4" } });
  if (url.includes("/upload/v1beta/files")) return J({}, 200, { "x-goog-upload-url": "https://upload.example/u1" });
  if (url.includes("upload.example")) { const n = (await new Response(init.body).arrayBuffer()).byteLength; assert.equal(n, 2048, "video streamed whole"); return J({ file: { state: "ACTIVE", uri: "files/1", name: "files/1", mimeType: "video/mp4" } }); }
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
// 2) ربط المالك
await tgPost(msg("/start")); assert.equal(get("owner").chatId, 55);
// 3) شخص آخر: يتجاهله
const before = sent.length; await tgPost({ message: { chat: { id: 99 }, text: "مرحبا" } }); assert.equal(sent.length, before); assert.equal(keys("in_").length, 0);
// 4) رسالة نصية: وارد + تصحية + رد سريع
await tgPost(msg("ضيف مهمة: أراجع العرض بكرا")); assert.equal(keys("in_").length, 1); assert.ok(get("wake").ts); assert.ok(calls.some((u) => u.includes("/routines/"))); assert.equal(sent.at(-1).text, "وصل، mo شغّال عليها.");
// 5) المهمة الدورية خلال المهلة: ما بتصحّي مرة ثانية
let fires = calls.filter((u) => u.includes("/routines/")).length;
await worker.scheduled({}, env, {}); assert.equal(calls.filter((u) => u.includes("/routines/")).length, fires);
// 6) بعد المهلة والوارد لسا موجود: بتصحّي
rows.set("wake", JSON.stringify({ ts: Date.now() - 11 * 60 * 1000 })); await worker.scheduled({}, env, {}); assert.equal(calls.filter((u) => u.includes("/routines/")).length, fires + 1);
// 7) صادر من mo: المهمة الدورية بتسلّمه وبتحذفه
rows.delete(keys("in_")[0]); rows.set("out_1", JSON.stringify({ text: "خطة اليوم" })); await worker.scheduled({}, env, {}); assert.equal(sent.at(-1).text, "خطة اليوم"); assert.equal(keys("out_").length, 0);
// 8) رابط ريل: ينحط بالدور، والتحليل يشتغل بالمهمة الدورية مع أزرار
await tgPost(msg("شوف https://www.instagram.com/reel/abc123/?igsh=x")); assert.equal(keys("job_").length, 1); assert.match(sent.at(-1).text, /وصل الريل/);
await worker.scheduled({}, env, {}); assert.equal(keys("job_").length, 0); assert.match(sent.at(-1).text, /الخلاصة/); assert.ok(sent.at(-1).reply_markup.inline_keyboard.length === 3); assert.match(sent.at(-1).text, /الرابط: https:\/\/www\.instagram\.com\/reel\/abc123\//);
// 9) ضغطة زر: طلب بالوارد فيه التحليل
await tgPost({ callback_query: { id: "c1", data: "reel:post", message: { message_id: 9, chat: { id: 55 }, text: sent.at(-1).text } } }); assert.equal(keys("in_").length, 1); assert.match(get(keys("in_")[0]).text, /فكرة منشور/);
// 10) تيك توك: يروح لـ mo الكامل كوارد
await tgPost(msg("https://www.tiktok.com/@a/video/1")); assert.equal(keys("in_").filter((k) => get(k).type === "reel").length, 1);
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
console.log("كل الاختبارات نجحت ·", writes, "كتابة بالمخزن خلال الاختبار");
