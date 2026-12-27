import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const WAREHOUSE = 1;

// المبالغ مخزّنة أعداداً صحيحة بأجزاء الألف من العملة لتفادي أخطاء الكسور العشرية.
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
  PRIMARY KEY (sale_id, product_id)
) WITHOUT ROWID;
`;

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec(SCHEMA);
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
