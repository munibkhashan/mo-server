CREATE TABLE IF NOT EXISTS kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated INTEGER NOT NULL DEFAULT 0
);

-- الروابط والملفات اللي بيبعتها منيب للبوت، مع محتواها بعد القراءة. بتنحذف بعد أسبوعين.
CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, value TEXT NOT NULL, updated INTEGER NOT NULL DEFAULT 0);
