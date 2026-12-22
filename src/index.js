// خادم mo على Cloudflare Workers.
// fetch: ويبهوك تلجرام وواجهات صغيرة. scheduled: كل دقيقة يسلّم الصادر، يشغّل تحليل ريل منتظر، ويصحّي mo إذا في وارد.
import { bind, readAll, dump, upsert, patch, del, claim, newId, log, shareClean } from "./store.js";
import { send, sendPhoto, tg, webhookSecret, COMMANDS } from "./telegram.js";
import { deliverNews, handleNews, newsReply, newsList } from "./news.js";
import { quickReply } from "./claude.js";
import { wakeMo } from "./fire.js";
import { reelEnabled, CHOICES, choiceRequest } from "./reel/index.js";
import { offer, press, runShareJob, shareStuck } from "./share.js";
import { projects, logIn, logQuick, logOut, record, howRequest, syncText, adopt } from "./inbox.js";
import { seedLibrary } from "./seed.js";

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const OK = () => json({ ok: true });
const VERSION = "2026-12-22 library-1";
const COOLDOWN = 10 * 60 * 1000; // جلسة mo بتاخد دقايق؛ ما نصحّي ثانية وهي لسا شغّالة
const JOB_MAX_AGE = 30 * 60 * 1000;
const STUCK = 30 * 60 * 1000;        // طلب بالوارد أقدم من هيك يعني mo مش عم يصحى
const REALERT = 3 * 60 * 60 * 1000;  // نفس التنبيه ما يتكرر قبل ٣ ساعات
const SHARE_KEEP = 180 * 24 * 60 * 60 * 1000; // المحتوى المقروء بنحتفظ فيه ست شهور
const BACKUP_EVERY = 7 * 24 * 60 * 60 * 1000;
// نبض المهام: كل مهمة مجدولة بتكتب علامة {date: "YYYY-MM-DD"} لما تخلص. إذا وصل الوقت (بتوقيت غزة) والعلامة مش لليوم، الحارس بينبّه.
// days: أيام الأسبوع (0 = الأحد)؛ بدونها يعني كل يوم. مهمة جديدة = سطر جديد هون + كتابة العلامة بتعليماتها.
const BEATS = [
  { sig: "morning", key: "morning", from: 8 * 60 + 30, until: 13 * 60, text: "خطة الصبح ما وصلت اليوم. مهمة «بداية اليوم» ما خلصت أو ما قدرت تكتب بالقاعدة. شوف آخر تشغيل إلها بالمهام المجدولة." },
  { sig: "mail", key: "beat_mail", from: 10 * 60 + 30, until: 14 * 60, text: "فرز الإيميلات ما اشتغل اليوم. مهمة «الإيميلات المهمة» ما خلصت أو ما قدرت تكتب بالقاعدة. شوف آخر تشغيل إلها." },
  { sig: "news", key: "beat_news", from: 13 * 60, until: 17 * 60, text: "أخبار كلود لنادي ما وصلتك اليوم. مهمة «mo · أخبار كلود لنادي» ما خلصت أو ما قدرت تكتب بالقاعدة. شوف آخر تشغيل إلها." },
  { sig: "community", key: "beat_community", days: [4], from: 11 * 60 + 15, until: 13 * 60, text: "تذكيرات لقاء المجتمع ما انجدولت اليوم. اللقاء 3 عصراً بتوقيت دبي: https://us02web.zoom.us/j/82397989045" },
];

function setup(env) {
  bind(env);
  // الأسرار والمتغيرات تُقرأ في باقي الكود من process.env.
  for (const k of Object.keys(env)) if (typeof env[k] === "string") process.env[k] = env[k];
}

export default {
  async fetch(request, env, ctx) {
    setup(env);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");
    try {
      if (path === "/api/telegram") return await telegram(request);
      if (path === "/api/flush") return await flush();
      if (path === "/api/health") return await health();
      if (path === "/api/setup") return await setWebhook(url);
      if (path === "/api/state") return await stateView(url);
      if (path === "/api/say") return await say(request, url);
      if (path === "/api/task") return await task(request, url);
      if (path === "/api/out") return await outbox(request, url);
      if (path === "/api/in") return await inbox(request, url);
      return json({ ok: true, name: "mo" });
    } catch (e) {
      console.error(path, e.message);
      return json({ ok: false, error: String(e.message).slice(0, 200) }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    setup(env);
    let all;
    try { all = await readAll(); } catch (e) { console.error("cron read", e.message); return; }
    try { await deliver(all); } catch (e) { console.error("cron flush", e.message); }
    try { await dueReminders(all, event.now); } catch (e) { console.error("cron remind", e.message); }
    try { await seedLibrary(all); } catch (e) { console.error("cron seed", e.message); }
    try { await wakeIfPending(all); } catch (e) { console.error("cron wake", e.message); }
    try { await runOneJob(all); } catch (e) { console.error("cron job", e.message); }
    try { await weeklyBackup(all, !!event.backup); } catch (e) { console.error("cron backup", e.message); }
    // الحارس: كل ربع ساعة يفحص وينبّه منيب على تلجرام إذا في إشي عالق.
    const t = new Date(event.scheduledTime || Date.now());
    if (event.watchdog || t.getUTCMinutes() % 15 === 0) {
      try { await watchdog(all, new URL(`https://${env.HOST || "mo.29nt2vnpm4.workers.dev"}`).host, event.now); } catch (e) { console.error("cron watchdog", e.message); }
    }
  },
};

// ---------- الصادر والتصحية ----------

async function deliver(all) {
  const owner = all.owner;
  if (!owner) return { sent: 0, pending: 0 };
  const keys = Object.keys(all).filter((k) => k.startsWith("out_")).sort();
  let sent = 0;
  for (const k of keys) {
    // نحجز الرسالة قبل الإرسال حتى ما تنبعت مرتين لو تزامن طلبان.
    if (!(await claim(k))) continue;
    const v = all[k] || {};
    try {
      if (v.news || v.photo) await deliverNews(v, v.chatId || owner.chatId, all);
      else await send(v.chatId || owner.chatId, String(v.text || "").slice(0, 4000));
      sent++;
    }
    catch (e) { console.error("flush", k, e.message); await upsert(k, v).catch(() => {}); continue; }
    // السجل بعد الإرسال، وغلطه ما بيوقف الرسائل.
    const n = v.news ? all[`news_${v.news}`] : null;
    await (v.news ? logOut("news", (n && n.title) || "خبر لنادي") : record(v)).catch((e) => console.error("log out", e.message));
  }
  return { sent, pending: keys.length - sent };
}

// تذكيرات مؤقتة: أي مهمة بتكتب rem_<أي إشي> = {"at": وقت بالملّي ثانية, "text": "..."}، والخادم بيبعتها لما يجي وقتها.
// التذكير اللي فاته أكثر من ساعتين (الخادم كان واقف مثلاً) بينحذف بدون إرسال.
const REMIND_STALE = 2 * 60 * 60 * 1000;
async function dueReminders(all, at) {
  const now = at || Date.now();
  if (!all.owner) return 0;
  let sent = 0;
  for (const k of Object.keys(all).filter((k) => k.startsWith("rem_")).sort()) {
    const v = all[k] || {};
    const when = Number(v.at) || 0;
    if (!when || when > now) continue;
    if (!(await claim(k))) continue;
    if (now - when > REMIND_STALE) continue;
    try { await send(v.chatId || all.owner.chatId, String(v.text || "").slice(0, 4000)); sent++; }
    catch (e) { console.error("remind", k, e.message); await upsert(k, v).catch(() => {}); continue; }
    await logOut("reminder", v.text).catch((e) => console.error("log rem", e.message));
  }
  return sent;
}

async function wakeIfPending(all) {
  const ins = Object.keys(all).filter((k) => k.startsWith("in_"));
  if (!ins.length) return "none";
  // طلبات انكتبت من تطبيق الماك: بتاخد تعليماتها وبتصحّي mo فوراً، زي رسالة تلجرام.
  const fresh = ins.filter((k) => all[k] && all[k].adopt);
  for (const k of fresh) { try { await upsert(k, await adopt({ chatId: all.owner && all.owner.chatId, ...all[k] })); } catch (e) { console.error("adopt", e.message); } }
  const last = Number(all.wake && all.wake.ts) || 0;
  if (!fresh.length && Date.now() - last < COOLDOWN) return "cooldown";
  // أول تصحية بعد 7 الصبح (عادة خطة اليوم): معها مزامنة جدول المهام، بنفس الجلسة.
  const today = gazaClock().date;
  if (gazaHour() >= 7 && !(all.sync && all.sync.date === today)) {
    try {
      await patch([
        { operation: "upsert", key: "sync", value: { date: today } },
        { operation: "upsert", key: "in_sync", value: { type: "msg", text: syncText(await projects()), ts: Date.now(), via: "server" } },
      ]);
    } catch (e) { console.error("sync", e.message); }
  }
  await upsert("wake", { ts: Date.now(), count: ins.length });
  const w = await wakeMo(`في ${ins.length} طلب بالوارد بانتظارك`);
  if (!w.ok) await upsert("wake", { ts: Date.now(), count: ins.length, fail: String(w.reason || "?").slice(0, 120) });
  return w.ok ? "fired" : `failed:${w.reason}`;
}

// ---------- النسخة الاحتياطية ----------
// مرة بالأسبوع، بالنهار بتوقيت غزة: ملف بكل محتوى القاعدة بيوصل منيب على تلجرام.

function gazaHour(d = new Date()) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Gaza", hour: "2-digit", hour12: false }).format(d));
}

// التاريخ بتوقيت غزة YYYY-MM-DD والدقيقة من بداية اليوم.
function gazaClock(d = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Gaza", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).map((p) => [p.type, p.value]));
  const h = Number(parts.hour) % 24;
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, minutes: h * 60 + Number(parts.minute), weekday: new Date(`${date}T12:00:00Z`).getUTCDay() };
}

async function weeklyBackup(all, force = false) {
  if (!all.owner) return "no-owner";
  const last = Number(all.backup && all.backup.ts) || 0;
  const h = gazaHour();
  if (!force && (Date.now() - last < BACKUP_EVERY || h < 9 || h >= 22)) return "not-yet";
  await upsert("backup", { ts: Date.now() }); // نحجز قبل الإرسال حتى ما ينبعت مرتين
  const rows = await dump();
  const day = new Date().toISOString().slice(0, 10);
  const file = new Blob([JSON.stringify({ db: "mo", at: new Date().toISOString(), rows }, null, 1)], { type: "application/json" });
  const form = new FormData();
  form.append("chat_id", String(all.owner.chatId));
  form.append("caption", `🗄️ نسخة mo الاحتياطية · ${day}\n${rows.length} سطر. خليها هون، بترجّع منها القاعدة لو صار إشي.`);
  form.append("document", file, `mo-backup-${day}.json`);
  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendDocument`, { method: "POST", body: form });
  if (!r.ok) { await upsert("backup", { ts: last }); throw new Error(`backup send ${r.status}`); }
  return "sent";
}

// ---------- الحارس ----------

async function watchdog(all, host, at) {
  await shareClean(Date.now() - SHARE_KEEP).catch((e) => console.error("share clean", e.message));
  const now = at || Date.now(); // at للاختبارات فقط
  const problems = [];

  const stuck = Object.keys(all).filter((k) => k.startsWith("in_") && now - (Number(all[k] && all[k].ts) || now) > STUCK);
  if (stuck.length) {
    const why = all.wake && all.wake.fail ? `\nآخر محاولة تصحية فشلت: ${all.wake.fail}` : "";
    problems.push({ sig: "inbox", text: `في ${stuck.length} طلب بالوارد مستني من أكثر من نص ساعة. يعني mo مش عم يصحى، غالباً مهمة «وارد فوري» أو التوكن تبعها.${why}` });
  }

  const g = gazaClock(new Date(now));
  const missing = (b) => !(all[b.key] && all[b.key].date === g.date);
  for (const b of BEATS) {
    if (b.days && !b.days.includes(g.weekday)) continue;
    if (g.minutes >= b.from && g.minutes < b.until && missing(b)) problems.push({ sig: b.sig, text: b.text });
  }

  const info = await tg("getWebhookInfo", {});
  const r = info && info.result;
  if (r) {
    const want = `https://${host}/api/telegram`;
    if (r.url !== want) {
      const fix = await tg("setWebhook", { url: want, secret_token: webhookSecret(), allowed_updates: ["message", "callback_query"], drop_pending_updates: false });
      problems.push({ sig: "hook-url", text: fix.ok ? "ربط تلجرام كان مفكوك ورجّعته لحالي. إذا بعتلي إشي بآخر ساعة وما رديت، ابعته كمان مرة." : "ربط تلجرام مفكوك وما قدرت أرجّعه. افتح /api/setup على الخادم." });
    } else if (r.last_error_date && now / 1000 - r.last_error_date < 20 * 60) {
      problems.push({ sig: "hook-err", text: `تلجرام مش عم يقدر يوصّلني رسايلك: ${String(r.last_error_message || "").slice(0, 120)}` });
    }
  }

  const prev = all.alert || null;
  if (!problems.length) {
    if (prev) {
      await del(["alert"]);
      // تنبيه النبض بينتهي لحاله بآخر نافذته؛ هاد مش حل، فما منبعت «تمام» إذا العلامة لسا ناقصة.
      const sigs = String(prev.sig || "").split(",");
      const stillMissing = BEATS.some((b) => sigs.includes(b.sig) && missing(b));
      if (!stillMissing) await send(all.owner.chatId, "✅ رجعت الأمور تمام. المشكلة اللي نبهتك عليها انحلّت.");
    }
    return "ok";
  }
  const sig = problems.map((p) => p.sig).sort().join(",");
  if (prev && prev.sig === sig && now - prev.ts < REALERT) return "quiet";
  if (!all.owner) return "no-owner";
  await send(all.owner.chatId, "⚠️ تنبيه من حارس mo:\n" + problems.map((p) => "• " + p.text).join("\n"));
  await upsert("alert", { sig, ts: now });
  return "alerted";
}

async function flush() {
  const all = await readAll();
  if (!all.owner) return json({ ok: true, sent: 0, note: "no owner" });
  const d = await deliver(all);
  let wake = "none";
  try { wake = await wakeIfPending(all); } catch (e) { wake = "error"; }
  return json({ ok: true, ...d, wake });
}

// ---------- قراءة المحتوى وتنفيذ الخيار (من المهمة الدورية لأن القراءة أطول من مهلة الرد) ----------

const JOB_STUCK = 6 * 60 * 1000; // أطول قراءة طبيعية (سحب + مشاهدة) أقل من هيك

async function runOneJob(all) {
  // قراءة وقفت بالنص (الصفحة علّقت أو الخادم قطعها): بنعيدها مرة، وبعدها بنحكي لمنيب.
  for (const k of Object.keys(all).filter((x) => x.startsWith("busy_"))) {
    const j = all[k] || {};
    if (Date.now() - (j.started || 0) < JOB_STUCK || !(await claim(k))) continue;
    if (!j.tries || j.tries < 2) { const again = "job_" + k.slice(5); all[again] = { ...j, ts: Date.now() }; await upsert(again, all[again]); }
    else await shareStuck(j).catch((e) => console.error("stuck", e.message));
  }
  const keys = Object.keys(all).filter((k) => k.startsWith("job_")).sort();
  for (const k of keys) {
    if (!(await claim(k))) continue;
    const j = all[k] || {};
    if (!j.share) continue;
    if (Date.now() - (j.ts || 0) > JOB_MAX_AGE) { if (!j.quiet) await send(j.chatId, "في محتوى ضل بالدور أكثر من نص ساعة وما انقرأ. ابعته كمان مرة.").catch(() => {}); continue; }
    const busy = "busy_" + k.slice(4);
    await upsert(busy, { ...j, started: Date.now(), tries: (j.tries || 0) + 1 });
    try { await runShareJob(j); } finally { await del([busy]); }
    return; // واحد لكل تشغيلة؛ الباقي بالدقيقة الجاية
  }
}

// ---------- تلجرام ----------

async function telegram(request) {
  if (request.method !== "POST") return json({ ok: true, hint: "telegram webhook" });
  if (!process.env.TELEGRAM_BOT_TOKEN || request.headers.get("x-telegram-bot-api-secret-token") !== webhookSecret()) return json({ ok: false }, 401);
  const body = await request.json().catch(() => ({}));
  if (body.callback_query) {
    if (String(body.callback_query.data || "").startsWith("nw:")) { try { await handleNews(body.callback_query); } catch (e) { console.error("news cb", e.message); } return OK(); }
    if (String(body.callback_query.data || "").startsWith("sh:")) return handleShare(body.callback_query);
    return handleChoice(body.callback_query);
  }

  const msg = body.message;
  if (!msg || !msg.chat) return OK();
  const chatId = msg.chat.id;
  const text = (msg.text || msg.caption || "").trim();

  try {
    const all = await readAll();

    if (!all.owner) {
      if (text.startsWith("/start")) {
        await upsert("owner", { chatId, name: (msg.from && msg.from.first_name) || "", username: (msg.from && msg.from.username) || "" });
        await log(all, "ربط المالك بتلجرام");
        await send(chatId, "أهلاً منيب. أنا mo.\nابعتلي أي رابط أو صورة أو ملف وبسألك شو بدك منه، أو اكتب لي أي مهمة أو سؤال.");
      }
      return OK();
    }
    if (all.owner.chatId !== chatId) return OK();

    if (text.startsWith("/start")) {
      await send(chatId, "موجود. ابعت رابط أو صورة أو ملف من أي تطبيق، أو اكتب طلبك.\n/status شو بعمل هلأ\n/today خطة اليوم\n/log آخر اللي عملته");
      return OK();
    }

    const cmd = text.split(/[\s@]/)[0].toLowerCase();
    const STATUS_WORDS = /^(شو بتعمل|شو عم تعمل|وين وصلت|شو وضعك|حالتك)/;
    if (cmd === "/status" || STATUS_WORDS.test(text)) { await deliver(all); await send(chatId, statusText(all)); return OK(); }
    if (cmd === "/today") { await send(chatId, todayText(all)); return OK(); }
    if (cmd === "/news") { await send(chatId, newsList(all)); return OK(); }
    // رد على رسالة خبر = تعديل عليه.
    if (msg.reply_to_message && text && (await newsReply(all, msg, text))) return OK();
    if (cmd === "/office") { await send(chatId, "مكتب mo صار تطبيق على الماك. افتحه من الـ Dock."); return OK(); }
    if (cmd === "/log") {
      const lines = Array.isArray(all.log) ? all.log.slice(-10) : [];
      await send(chatId, lines.length ? "📜 آخر اللي عملته:\n" + lines.join("\n") : "السجل فاضي لسا.");
      return OK();
    }

    await deliver(all);

    // محتوى من أي مكان (رابط، ملف، صورة، رسالة محوّلة): بنسأل شو بده منه قبل ما نقرأه.
    if (reelEnabled() && (await offer(msg))) return OK();

    if (!text) { await send(chatId, "ابعت رابط أو ملف أو صورة أو نص. الصوت لسا ما بفهمه، إلا إذا حوّلتلي إياه من محادثة ثانية."); return OK(); }

    await askMo(all, text, chatId);
    return OK();
  } catch (e) {
    console.error("telegram", e.message);
    try { await send(chatId, "صار خطأ عندي، جرّب كمان شوي."); } catch {}
    return json({ ok: false });
  }
}

// رسالة عادية: وارد لـ mo + تصحية + رد سريع.
async function askMo(all, text, chatId) {
  let id = null, how;
  try { const list = await projects(); id = await logIn(text, list); if (id) how = howRequest(id, list); } catch (e) { console.error("log in", e.message); }
  await patch([
    { operation: "upsert", key: newId("in"), value: { type: "msg", text: text.slice(0, 4000), ts: Date.now(), chatId, ...(how ? { how } : {}) } },
    { operation: "upsert", key: "wake", value: { ts: Date.now(), count: 1 } },
  ]);
  const w = await wakeMo(`طلب من منيب: ${text.slice(0, 300)}`);
  const reply = await quickReply(text, summarizeState(all));
  if (id && reply) await logQuick(id, reply).catch((e) => console.error("log quick", e.message));
  await send(chatId, reply || (w.ok ? "وصل 👌 بشتغل عليه هلأ وبرجعلك." : "سجّلتها وبرجعلك أول ما أصحى."));
}

// ضغطة على خيارات المحتوى.
async function handleShare(cq) {
  try {
    const all = await readAll();
    const request = await press(cq, all.owner);
    if (request) await askMo(all, request, cq.message.chat.id);
  } catch (e) { console.error("share cb", e.message); }
  return OK();
}

// ضغطة زر تحت التحليل: تتحول لطلب في وارد mo.
async function handleChoice(cq) {
  try {
    const m = cq.message;
    const key = String(cq.data || "").startsWith("reel:") ? cq.data.slice(5) : "";
    const all = await readAll();
    if (!m || !m.chat || !all.owner || all.owner.chatId !== m.chat.id || !CHOICES[key]) {
      await tg("answerCallbackQuery", { callback_query_id: cq.id });
      return OK();
    }
    await tg("answerCallbackQuery", { callback_query_id: cq.id, text: CHOICES[key].label });
    await tg("editMessageReplyMarkup", { chat_id: m.chat.id, message_id: m.message_id, reply_markup: { inline_keyboard: [] } });
    const ask = choiceRequest(key, m.text);
    if (!ask) { await send(m.chat.id, "تمام، تجاهلته."); return OK(); }
    await patch([
      { operation: "upsert", key: newId("in"), value: { type: "msg", text: ask, ts: Date.now(), chatId: m.chat.id } },
      { operation: "upsert", key: "wake", value: { ts: Date.now(), count: 1 } },
    ]);
    const w = await wakeMo(`منيب اختار للريل: ${CHOICES[key].label}`);
    await send(m.chat.id, `✅ ${CHOICES[key].label}. ` + (w.ok ? "بشتغل عليها هلأ وبرجعلك." : "سجّلتها وبرجعلك أول ما أصحى."));
  } catch (e) { console.error("choice", e.message); }
  return OK();
}

function summarizeState(all) {
  const s = all.state || {};
  const parts = [];
  if (s.now) parts.push(`يشتغل الآن: ${s.now}`);
  if (Array.isArray(s.today) && s.today.length) parts.push(`مهام اليوم: ${s.today.map((t) => (typeof t === "string" ? t : t.title)).join("؛ ")}`);
  if (Array.isArray(all.log) && all.log.length) parts.push(`آخر السجل: ${all.log.slice(-4).join(" | ")}`);
  return parts.join("\n").slice(0, 1200);
}

function pendingCounts(all) {
  const ins = Object.keys(all).filter((k) => k.startsWith("in_")).map((k) => all[k]);
  return { reels: ins.filter((v) => v.type === "reel").length + Object.keys(all).filter((k) => /^(?:job|busy)_/.test(k)).length, msgs: ins.filter((v) => v.type === "msg").length };
}

function statusText(all) {
  const s = all.state || {};
  const p = pendingCounts(all);
  const out = [];
  out.push(s.now ? `🟢 هلأ: ${s.now}` : "⚪ هلأ: مستني، ما في شغل شغّال.");
  if (s.next) out.push(`⏭️ الجاي: ${s.next}`);
  const q = [];
  if (p.reels) q.push(`${p.reels} محتوى`);
  if (p.msgs) q.push(`${p.msgs} طلب`);
  if (q.length) out.push(`📥 بالدور: ${q.join(" و")}`);
  if (Array.isArray(s.today) && s.today.length) out.push(`✅ اليوم: ${s.today.filter((t) => t && t.done).length} من ${s.today.length} مهام`);
  if (Array.isArray(s.asks) && s.asks.length) out.push(`❓ بستناك: ${s.asks[0]}`);
  const last = Array.isArray(all.log) ? all.log.slice(-3) : [];
  if (last.length) out.push("📜 آخر شي:\n" + last.join("\n"));
  if (s.updated) out.push(`🕒 آخر تحديث: ${s.updated}`);
  return out.join("\n");
}

function todayText(all) {
  const s = all.state || {};
  if (!Array.isArray(s.today) || !s.today.length) return "خطة اليوم لسا ما انكتبت. بتنكتب كل صباح.";
  return "📋 خطة اليوم:\n" + s.today.map((t) => {
    const o = typeof t === "string" ? { title: t } : t;
    return `${o.done ? "✅" : "⬜"} ${o.title}${o.wait ? ` (ينتظر: ${o.wait})` : ""}`;
  }).join("\n");
}

// ---------- واجهات صغيرة ----------

// مفتاح داخلي محفوظ بالقاعدة نفسها (cfg.key). بيستعمله mo والمهام المجدولة اللي ما عندها وصول للقاعدة.
function keyOk(url, all) {
  const k = url.searchParams.get("k");
  return !!k && !!(all.cfg && all.cfg.key) && k === all.cfg.key;
}

async function textOf(request, url) {
  if (request.method === "POST") { const b = await request.json().catch(() => ({})); return String(b.text || "").trim(); }
  return String(url.searchParams.get("text") || "").trim();
}

// رسالة لمنيب على تلجرام فوراً.
async function outbox(request, url) {
  const all = await readAll();
  if (!keyOk(url, all)) return json({ ok: false }, 401);
  const text = (await textOf(request, url)).slice(0, 4000);
  if (!text) return json({ ok: false, error: "no text" }, 400);
  if (!all.owner) return json({ ok: false, error: "no owner" }, 409);
  try { await send(all.owner.chatId, text); return json({ ok: true, sent: true }); }
  catch (e) { await upsert(newId("out"), { text }); return json({ ok: true, sent: false, queued: true }); }
}

// طلب جديد بوارد mo، وبيصحّيه.
async function inbox(request, url) {
  const all = await readAll();
  if (!keyOk(url, all)) return json({ ok: false }, 401);
  const text = (await textOf(request, url)).slice(0, 6000);
  if (!text) return json({ ok: false, error: "no text" }, 400);
  await patch([
    { operation: "upsert", key: newId("in"), value: { type: "msg", text, ts: Date.now(), chatId: all.owner && all.owner.chatId, via: url.searchParams.get("via") || "task" } },
    { operation: "upsert", key: "wake", value: { ts: Date.now(), count: 1 } },
  ]);
  const w = await wakeMo(text.slice(0, 300));
  return json({ ok: true, woke: w.ok });
}

async function health() {
  const need = ["TELEGRAM_BOT_TOKEN", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "APIFY_TOKEN", "MO_FIRE_URL", "MO_FIRE_TOKEN"];
  const env = {};
  for (const k of need) env[k] = !!process.env[k];
  let db = false, owner = false;
  try { const all = await readAll(); db = true; owner = !!all.owner; } catch (e) { db = false; }
  return json({ ok: db && env.TELEGRAM_BOT_TOKEN, db, owner, env, version: VERSION });
}

// يسجّل ويبهوك تلجرام على عنوان هذا الخادم نفسه. آمن للفتح أكثر من مرة.
async function setWebhook(url) {
  if (!process.env.TELEGRAM_BOT_TOKEN) return json({ ok: false, error: "TELEGRAM_BOT_TOKEN missing" }, 500);
  const r = await tg("setWebhook", { url: `https://${url.host}/api/telegram`, secret_token: webhookSecret(), allowed_updates: ["message", "callback_query"], drop_pending_updates: false });
  await tg("setMyCommands", { commands: COMMANDS });
  return json({ ok: !!r.ok, description: r.description || "" });
}

async function stateView(url) {
  const all = await readAll();
  if (!keyOk(url, all)) return json({ ok: false }, 401);
  return json({ ok: true, state: all.state || {}, log: Array.isArray(all.log) ? all.log : [], queue: pendingCounts(all), now: Date.now() });
}

async function say(request, url) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const all = await readAll();
  if (!keyOk(url, all)) return json({ ok: false }, 401);
  const body = await request.json().catch(() => ({}));
  const text = String(body.text || "").trim().slice(0, 4000);
  if (!text) return json({ ok: false }, 400);
  await upsert(newId("in"), { type: "msg", text, ts: Date.now(), chatId: all.owner && all.owner.chatId, via: "office" });
  const w = await wakeMo(`طلب من منيب (المكتب): ${text.slice(0, 300)}`);
  return json({ ok: true, woke: w.ok });
}

async function task(request, url) {
  if (request.method !== "POST") return json({ ok: false }, 405);
  const all = await readAll();
  if (!keyOk(url, all)) return json({ ok: false }, 401);
  const body = await request.json().catch(() => ({}));
  const titles = (Array.isArray(body.titles) ? body.titles : []).map((t) => String(t || "").trim()).filter(Boolean).slice(0, 12);
  const done = body.done !== false;
  if (!titles.length) return json({ ok: false }, 400);
  const state = all.state || {};
  const today = Array.isArray(state.today) ? state.today.map((t) => ({ ...t })) : [];
  const hit = [];
  for (const t of today) if (titles.includes(String(t.title || "").trim())) { t.done = done; hit.push(t.title); }
  if (!hit.length) return json({ ok: false, error: "no-match" }, 404);
  const next = (today.find((t) => !t.done) || {}).title || "";
  await upsert("state", { ...state, today, next });
  return json({ ok: true, today });
}
