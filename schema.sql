CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated INTEGER NOT NULL DEFAULT 0
);

-- الروابط والملفات اللي بيبعتها منيب للبوت، مع محتواها بعد القراءة. بتنحذف بعد أسبوعين.
CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL DEFAULT 0);

-- سجل تلجرام (الجدول من خطة المكتب). direction: in طلب من منيب، out رسالة من mo لحاله.
-- kind: task, question, work, note للطلبات، و plan, mail, reminder, news, other لرسائل mo.
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL DEFAULT 'telegram', direction TEXT NOT NULL, text TEXT, project_id TEXT, task_id TEXT, ref TEXT, created INTEGER NOT NULL DEFAULT (unixepoch()), kind TEXT, quick TEXT, reply TEXT, reply_at INTEGER);
