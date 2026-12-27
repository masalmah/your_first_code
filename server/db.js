import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const WAREHOUSE = 1;

// المبالغ والكميات مخزّنة أعداداً صحيحة بأجزاء الألف (1.5 كيلوغرام = 1500) لتفادي أخطاء الكسور العشرية.
// unit_cost و unit_price و price و cost هي للوحدة الكاملة.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('warehouse','shop')),
  phone TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  pass TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin','shop')),
  location_id INTEGER NOT NULL REFERENCES locations(id)
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  fractional INTEGER NOT NULL DEFAULT 0,
  tax_rate INTEGER, -- فارغ: النسبة العامة
  tax_rate2 INTEGER,
  cost INTEGER NOT NULL CHECK (cost >= 0),
  price INTEGER NOT NULL CHECK (price >= 0),
  min_warehouse INTEGER NOT NULL DEFAULT 0 CHECK (min_warehouse >= 0),
  min_shop INTEGER NOT NULL DEFAULT 0 CHECK (min_shop >= 0),
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS stock (
  location_id INTEGER NOT NULL REFERENCES locations(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL CHECK (qty >= 0),
  PRIMARY KEY (location_id, product_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS movements (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('purchase','transfer_out','transfer_in','sale','return','adjust')),
  location_id INTEGER NOT NULL REFERENCES locations(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL,
  unit_cost INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0, -- المدفوع، شاملاً الضريبة وبعد الخصم
  tax INTEGER NOT NULL DEFAULT 0, -- مجموع الضريبتين
  tax2 INTEGER NOT NULL DEFAULT 0, -- جزء الضريبة الثانية منه
  discount INTEGER NOT NULL DEFAULT 0,
  ref TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS movements_ts ON movements(ts);
CREATE INDEX IF NOT EXISTS movements_loc ON movements(location_id, ts);
CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  supplier TEXT NOT NULL,
  total INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  location_id INTEGER NOT NULL REFERENCES locations(id),
  status TEXT NOT NULL CHECK (status IN ('pending','shipped','received','rejected','cancelled')),
  created TEXT NOT NULL,
  shipped TEXT,
  received TEXT,
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER NOT NULL REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS order_items (
  order_id INTEGER NOT NULL REFERENCES orders(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  requested INTEGER NOT NULL CHECK (requested > 0),
  shipped INTEGER,
  received INTEGER,
  PRIMARY KEY (order_id, product_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY,
  location_id INTEGER NOT NULL REFERENCES locations(id),
  ts TEXT NOT NULL,
  gross INTEGER NOT NULL,
  discount INTEGER NOT NULL,
  tax INTEGER NOT NULL,
  tax2 INTEGER NOT NULL,
  inclusive INTEGER NOT NULL,
  total INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS sales_loc ON sales(location_id, ts);
CREATE TABLE IF NOT EXISTS sale_items (
  sale_id INTEGER NOT NULL REFERENCES sales(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  returned INTEGER NOT NULL DEFAULT 0 CHECK (returned >= 0 AND returned <= qty),
  price INTEGER NOT NULL,
  cost INTEGER NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  refunded INTEGER NOT NULL DEFAULT 0,
  gross INTEGER NOT NULL,
  discount INTEGER NOT NULL,
  tax INTEGER NOT NULL,
  tax2 INTEGER NOT NULL,
  tax_rate INTEGER NOT NULL,
  tax_rate2 INTEGER NOT NULL,
  PRIMARY KEY (sale_id, product_id)
) WITHOUT ROWID;
`;

// كل خطوة تنقل القاعدة من رقم نسختها إلى الذي يليه. لا تُعدّل خطوة منشورة؛ أضف خطوة جديدة.
const UPGRADES = [
  // الكميات من أعداد كاملة إلى أجزاء الألف، مع وحدات تقبل الكسور
  `ALTER TABLE products ADD COLUMN fractional INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE movements ADD COLUMN amount INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sale_items ADD COLUMN amount INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sale_items ADD COLUMN refunded INTEGER NOT NULL DEFAULT 0;
   UPDATE movements SET amount = CASE WHEN type IN ('sale','return') THEN -qty*unit_price ELSE 0 END, qty = qty*1000;
   UPDATE sale_items SET amount = qty*price, refunded = returned*price, qty = qty*1000, returned = returned*1000;
   UPDATE products SET min_warehouse = min_warehouse*1000, min_shop = min_shop*1000;
   UPDATE stock SET qty = qty*1000;
   UPDATE order_items SET requested = requested*1000, shipped = shipped*1000, received = received*1000;`,
  // الضريبة والخصومات
  `ALTER TABLE products ADD COLUMN tax_rate INTEGER;
   ALTER TABLE products ADD COLUMN tax_rate2 INTEGER;
   ALTER TABLE movements ADD COLUMN tax INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE movements ADD COLUMN tax2 INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE movements ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sales ADD COLUMN gross INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sales ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sales ADD COLUMN tax INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sales ADD COLUMN tax2 INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sales ADD COLUMN inclusive INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE sale_items ADD COLUMN gross INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sale_items ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sale_items ADD COLUMN tax INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sale_items ADD COLUMN tax2 INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sale_items ADD COLUMN tax_rate INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sale_items ADD COLUMN tax_rate2 INTEGER NOT NULL DEFAULT 0;
   UPDATE sales SET gross = total;
   UPDATE sale_items SET gross = amount;`,
];
function upgrade(db, path) {
  const from = db.prepare('PRAGMA user_version').get().user_version;
  if (from > UPGRADES.length) throw new Error('قاعدة البيانات من نسخة أحدث من هذا البرنامج');
  if (from === UPGRADES.length) return;
  const bak = `${path}.v${from}.bak`;
  if (path !== ':memory:' && !existsSync(bak)) db.prepare('VACUUM INTO ?').run(bak);
  tx(db, () => db.exec(`${UPGRADES.slice(from).join('\n')} PRAGMA user_version=${UPGRADES.length};`));
}

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='products'").get()) upgrade(db, path);
  else db.exec(`${SCHEMA} PRAGMA user_version=${UPGRADES.length};`);
  return db;
}

export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
