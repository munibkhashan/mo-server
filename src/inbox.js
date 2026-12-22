// سجل تلجرام: كل طلب من منيب مع رده، ونتيجة كل محتوى، وكل اللي بعته mo. منه بتنعرض شاشة «الوارد» بتطبيق الماك.
// الربط بالمرجع ref: "m<رقم الرسالة>" لطلب، و "s:<معرّف المحتوى>:<الخيار>" لمحتوى. mo بيرجّعه مع كل out_.
import { rowsOf, run, sharePatch, waitingShares } from "./store.js";

const norm = (s) => String(s || "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[\u064b-\u0652]/g, "").toLowerCase();
const ALIAS = { broasted: ["بروستد", "بروستيد", "broasted"], nice: ["نايس", "nice cafe"], nadi: ["نادي", "مجتمع", "nadi"], website: ["موقعي", "موقع الشخصي", "munibkhashan com"], geo: ["جيو", "geo"], quo: ["كيو", "quo"], social: ["سوشيال", "انستغرام", "انستا", "لينكدان", "لينكدين", "linkedin"], mo: ["مصنع المحتوي", "تطبيق mo", "تطبيق مو"], "her-narrative": ["سرديتها"], "ai-creatives": ["مسار الابداع"], "linkedin-course": ["دوره لينكد"] };

export async function projects() {
  try { return await rowsOf("SELECT id, name, notion_url FROM projects ORDER BY sort"); } catch { return []; }
}
// تخمين أولي من كلمات الرسالة؛ mo بيصلّحه لما ينفّذ الطلب.
export function projectOf(text, list) {
  const n = " " + norm(text).replace(/https?:\/\/\S+/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ") + " ";
  // الأخص أول: «دورة لينكدإن» قبل «لينكدإن».
  for (const id of ["linkedin-course", "her-narrative", "ai-creatives", "broasted", "nice", "nadi", "website", "geo", "quo", "mo", "social"]) {
    if (list.some((p) => p.id === id) && ALIAS[id].some((a) => new RegExp(`\\s[وفلبع]?(?:ال|لل)?${norm(a)}`, "u").test(n))) return id;
  }
  return null;
}
export function guessKind(text) {
  const t = norm(text);
  if (/^(?:يا mo )?(?:ضيف|اضف|ذكرني|سجل|مهمه|لازم)(?:\s|:|$)/.test(t)) return "task";
  if (/[؟?]/.test(t) || /^(?:شو|كيف|ليش|وين|متي|ايمتي|هل|مين|كم|ايش)\s/.test(t)) return "question";
  return "work";
}

export async function logIn(text, list) {
  const r = await run("INSERT INTO messages (channel, direction, kind, text, project_id) VALUES ('telegram', 'in', ?, ?, ?)", [guessKind(text), text.slice(0, 4000), projectOf(text, list)]);
  return r.meta && r.meta.last_row_id;
}
export const logQuick = (id, text) => run("UPDATE messages SET quick = ? WHERE id = ?", [text.slice(0, 2000), id]);
export const logOut = (kind, text) => run("INSERT INTO messages (channel, direction, kind, text) VALUES ('telegram', 'out', ?, ?)", [kind, String(text || "").slice(0, 6000)]);

const outKind = (t) => /خطة اليوم|خطة الصبح|صباح/.test(t.slice(0, 120)) ? "plan" : /إيميل|ايميل|البريد/.test(t.slice(0, 160)) ? "mail" : /^⏰|تذكير|بعد \S+ دقايق/.test(t.slice(0, 80)) ? "reminder" : "other";

// رسالة طلعت من mo لتلجرام: يا إما رد على طلب، يا نتيجة محتوى، يا رسالة منه لحاله (خطة، إيميلات...).
export async function record(v) {
  const text = String(v.text || "").trim();
  if (!text) return;
  let ref = String(v.ref || "");
  const kind = outKind(text);
  if (!ref && kind === "other") {
    // mo نسي المرجع: إذا في إشي واحد بس مستني رد من آخر ٤٥ دقيقة، فهو إله.
    const open = (await rowsOf("SELECT id FROM messages WHERE direction = 'in' AND reply IS NULL AND created > unixepoch() - 2700")).map((r) => "m" + r.id);
    const all = [...open, ...(await waitingShares(45 * 60 * 1000))];
    if (all.length === 1) ref = all[0];
  }
  const m = ref.match(/^m(\d+)$/), s = ref.match(/^s:([^:]+):(\w+)$/);
  if (m) return run("UPDATE messages SET reply = CASE WHEN reply IS NULL THEN ? ELSE reply || char(10) || char(10) || ? END, reply_at = unixepoch() WHERE id = ?", [text, text, m[1]]);
  if (s) return sharePatch(s[1], { waits: { [s[2]]: null }, results: { [s[2]]: { at: Date.now(), text: text.slice(0, 20000) } } });
  return logOut(kind, text);
}

// ---------- تعليمات مرافقة لكل وارد (mo بيقرأها مع الطلب) ----------

const replyRule = (ref) => `الرد على تلجرام: مفتاح out_ بهالشكل بالضبط {"text": "...", "ref": "${ref}"}. الـ ref بيربط الرد بطلبه بتطبيق الماك، فلا تنساه بأي رسالة عن هالطلب.`;
const projectList = (list) => list.map((p) => `${p.id} = ${p.name}`).join("، ");

// كل مسودة محتوى أو معرفة بتنكتب بالخزنة لازم تنزل بجدول library كمان، لأن التطبيق ما بيشوف الخزنة.
const libraryRule = `وإذا كتبت أو عدّلت ملف محتوى بـ mo/مسودات (منشور، سكربت ريل، كاروسيل) أو ملف بـ mo/معرفة، نزّله كمان بجدول المكتبة (d1_database_query مع params):
   INSERT INTO library (id, section, body) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body, updated = unixepoch()
   params: [مسار الملف بالخزنة زي 'mo/مسودات/سكربت ريل - العنوان.md', 'post' للمحتوى أو 'knowledge' للمعرفة, نص الملف كامل زي ما هو مع الترويسة]
   هيك بيلاقيه منيب بشاشة «الوارد» وبينسخه. خلي عناوين الأقسام زي باقي الملفات (## النص، ## شريحة 1 · هوك، ## اللقطة 1، ## الكابشن، ## ناقصني منك).`;

export const howShare = (id, action) => `${replyRule(`s:${id}:${action}`)}\n${libraryRule}`;
export const howRequest = (id, list) => `${replyRule("m" + id)}
وبعد ما تنفّذه، حدّث القاعدة نفسها (d1_database_query):
1) UPDATE messages SET kind = '<النوع>', project_id = <المشروع> WHERE id = ${id}
   النوع: task أو question أو work أو note. المشروع واحد من هدول بين علامتي اقتباس، أو NULL إذا ما بيخص مشروع: ${projectList(list)}
2) إذا انضافت مهمة بنوشن، ضيفها كمان لجدول التطبيق:
   INSERT INTO tasks (id, title, project_id, assignee, status, priority, due, source, source_ref) VALUES ('n-<رقم صفحة نوشن بدون شرطات>', '<العنوان>', <المشروع>, 'munib', 'todo', '<high أو med أو low>', <'YYYY-MM-DD' أو NULL>, 'telegram', '<رابط الصفحة>') ON CONFLICT(id) DO NOTHING
3) إذا منيب قال إنه خلّص مهمة: UPDATE tasks SET status = 'done', done_at = unixepoch(), updated = unixepoch() WHERE id = '<المعرّف>'
4) ${libraryRule}`;

// مرة كل يوم مع أول تصحية (خطة الصبح): جدول المهام بيلحق نوشن، لأن جيو ومنيب بيعدّلوا هناك.
export const syncText = (list) => `مزامنة المهام (طلب من الخادم، مرة كل يوم). لا ترد عليه على تلجرام، واعمله آخر إشي بعد باقي الوارد.
اقرأ من قاعدة «المهام» بنوشن (collection://25285d68-6eb6-41ac-9d3f-808e8883dbc7) كل المهام غير المنجزة، واللي انجزت بآخر 7 أيام. وقارنها بجدول tasks بقاعدة D1. المعرّف: id = 'n-' + رقم صفحة نوشن بدون شرطات.
- مش موجودة بالجدول وغير منجزة: INSERT INTO tasks (id, title, project_id, assignee, status, priority, due, this_week, source, source_ref) VALUES (...) ON CONFLICT(id) DO NOTHING. assignee = 'munib' و source = 'notion' و source_ref = رابط الصفحة.
- منجزة بنوشن ومفتوحة بالجدول: UPDATE tasks SET status = 'done', done_at = unixepoch(), updated = unixepoch() WHERE id = ...
- تغيّر عنوانها أو موعدها أو حالتها أو أولويتها بنوشن: حدّثها مع updated = unixepoch()، بس إذا آخر تعديل على صفحتها بنوشن أحدث من COALESCE(updated, created) بالجدول (ثواني unix). إذا الجدول أحدث فمنيب عدّلها من تطبيق الماك، فاتركها زي ما هي. ولا تلمس assignee.
- done بالجدول ولسا مفتوحة بنوشن: اتركها done.
- لا تحذف ولا سطر.
القيم: لم تبدأ = todo، جاري = doing، متوقف = blocked، منجز = done. عالية = high، متوسطة أو فاضية = med، منخفضة = low. هذا الأسبوع = 1 أو 0.
المشروع من علاقة «المشروع» بنوشن: ${list.filter((p) => p.notion_url).map((p) => `${p.notion_url.split("/").pop()} = ${p.id}`).join("، ")}. بدون علاقة: خمّن من العنوان (المجتمع أو نادي = nadi) أو NULL.
وبعدها المكتبة: قارن ملفات mo/مسودات (اللي اسمها بيبدأ بـ منشور أو فكرة منشور أو سكربت ريل أو كاروسيل) و mo/معرفة بالخزنة مع SELECT id, updated FROM library.
- ملف مش بالجدول: ضيفه. ملف تغيّر بالخزنة بآخر يومين وأحدث من updated: حدّثه. ${libraryRule}
- لا تلمس عمود state، ولا تحذف ولا سطر.
سجّل بالـ log سطر واحد: كم مهمة انضافت وكم تحدّثت، وكم ملف نزل بالمكتبة.`;

// طلب انكتب من تطبيق الماك: بينسجّل زي طلب تلجرام وبياخد نفس التعليمات، عشان رده يرجع لنفس الشاشة.
export async function adopt(v) {
  const list = await projects(), id = await logIn(v.text, list);
  if (v.project_id && id) await run("UPDATE messages SET project_id = ? WHERE id = ?", [v.project_id, id]);
  const { adopt: _, ...rest } = v;
  return { ...rest, ...(id ? { how: howRequest(id, list) } : {}) };
}
