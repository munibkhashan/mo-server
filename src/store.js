// مخزن mo على Cloudflare D1: جدول واحد kv(key, value JSON).
// نفس واجهة المخزن القديم حتى يبقى باقي الكود كما هو.
let DB = null;
export function bind(env) { DB = env.DB; }

export async function readAll() {
  const { results } = await DB.prepare("SELECT key, value FROM kv").all();
  const out = {};
  for (const r of results || []) { try { out[r.key] = JSON.parse(r.value); } catch { out[r.key] = r.value; } }
  return out;
}

// كل الأسطر كما هي (للنسخة الاحتياطية).
export async function dump() {
  const { results } = await DB.prepare("SELECT key, value, updated FROM kv ORDER BY key").all();
  return results || [];
}

export async function patch(items) {
  if (!items.length) return;
  const now = Date.now();
  const stmts = items.map((it) =>
    it.operation === "delete"
      ? DB.prepare("DELETE FROM kv WHERE key = ?").bind(it.key)
      : DB.prepare("INSERT INTO kv (key, value, updated) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated = excluded.updated")
          .bind(it.key, JSON.stringify(it.value), now)
  );
  await DB.batch(stmts);
}

export const upsert = (key, value) => patch([{ operation: "upsert", key, value }]);
export const del = (keys) => patch(keys.map((key) => ({ operation: "delete", key })));

// يحذف المفتاح ويرجع true فقط لمن حذفه فعلاً (لحجز مهمة مرة واحدة).
export async function claim(key) {
  const r = await DB.prepare("DELETE FROM kv WHERE key = ?").bind(key).run();
  return !!(r.meta && r.meta.changes);
}

export function newId(prefix) {
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 6);
  return `${prefix}_${t}_${r}`;
}

function hhmm() {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Gaza", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
}

export async function log(all, text) {
  const lines = Array.isArray(all.log) ? all.log.slice() : [];
  lines.push(`${hhmm()} ${text}`);
  all.log = lines.slice(-12);
  await upsert("log", all.log);
}

// ---------- الروابط والملفات اللي بيبعتها منيب (جدول shares) ----------
// جدول لحاله، مش بـ kv: نصوص المقالات طويلة، و mo بيقرأ kv كاملة كل مرة بيصحى.

export async function shareNew(id, value) {
  const r = await DB.prepare("INSERT INTO shares (id, value, updated) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING").bind(id, JSON.stringify(value), Date.now()).run();
  return !!(r.meta && r.meta.changes); // false يعني موجود من قبل (صورة ثانية من نفس الألبوم)
}
export async function sharePut(id, value) {
  await DB.prepare("INSERT INTO shares (id, value, updated) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET value = excluded.value, updated = excluded.updated").bind(id, JSON.stringify(value), Date.now()).run();
}
export async function shareGet(id) {
  const { results } = await DB.prepare("SELECT id, value FROM shares WHERE id = ?").bind(id).all();
  return results && results[0] ? JSON.parse(results[0].value) : null;
}
// صور الألبوم: كل صورة سطر "<id>:<رقم الرسالة>".
export async function shareFiles(id) {
  const { results } = await DB.prepare("SELECT id, value FROM shares WHERE id > ? AND id < ? ORDER BY id").bind(id + ":", id + ";").all();
  return (results || []).map((r) => JSON.parse(r.value));
}
export async function shareClean(before) {
  await DB.prepare("DELETE FROM shares WHERE updated < ?").bind(before).run();
}
