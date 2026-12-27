import { randomBytes } from 'node:crypto';
import { tx, WAREHOUSE } from './db.js';
import { hashPassword } from './auth.js';
import * as svc from './service.js';

/** ينشئ المستودع والمحلات العشرة وحساباتها أول مرة. حسابات المحلات معطّلة حتى يضع المدير كلمة مرورها. */
export function init(db, adminPassword) {
  if (db.prepare('SELECT 1 FROM users').get()) return null;
  const pass = adminPassword || randomBytes(9).toString('base64url');
  if (pass.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters');
  tx(db, () => {
    const loc = db.prepare('INSERT INTO locations (id,name,kind) VALUES (?,?,?)');
    const usr = db.prepare('INSERT INTO users (username,pass,role,location_id) VALUES (?,?,?,?)');
    loc.run(WAREHOUSE, 'المستودع المركزي', 'warehouse');
    usr.run('admin', hashPassword(pass), 'admin', WAREHOUSE);
    for (let i = 1; i <= 10; i++) {
      loc.run(WAREHOUSE + i, `محل ${i}`, 'shop');
      usr.run(`shop${i}`, null, 'shop', WAREHOUSE + i);
    }
    const set = db.prepare('INSERT INTO settings VALUES (?,?)');
    set.run('company', 'نظام إدارة المخزون');
    set.run('currency', 'دينار');
  });
  return pass;
}

export const DEMO_PASSWORD = 'demo1234';

export function demo(db) {
  if (!init(db, DEMO_PASSWORD)) return;
  db.prepare("UPDATE users SET pass=? WHERE role='shop'").run(hashPassword(DEMO_PASSWORD));
  svc.saveSettings(db, { company: 'نظام إدارة المخزون', currency: 'دولار أمريكي', tax_id: '', tax_on: true, discount_on: true, tax_name: 'ضريبة الولاية', tax_rate: 10500, tax_name2: 'ضريبة البلدية', tax_rate2: 1000, tax_inclusive: false, max_discount: 10000 });
  let s = 7;
  const rnd = (a, b) => { s = (s * 48271) % 2147483647; return a + (s % (b - a + 1)); };
  const admin = db.prepare("SELECT * FROM users WHERE role='admin'").get();
  const shops = db.prepare("SELECT * FROM users WHERE role='shop' ORDER BY id").all();
  [
    ['زيت محرك 5W-30', 'زيوت', 'عبوة', 9, 13.5], ['زيت محرك 10W-40', 'زيوت', 'عبوة', 7.5, 11], ['زيت فرامل', 'زيوت', 'عبوة', 2, 3.5], ['زيت جير', 'زيوت', 'عبوة', 6, 9],
    ['فلتر زيت', 'فلاتر', 'قطعة', 1.75, 3.5], ['فلتر هواء', 'فلاتر', 'قطعة', 2.5, 5], ['فلتر مكيف', 'فلاتر', 'قطعة', 2.25, 4.5],
    ['سائل تبريد', 'تبريد', 'عبوة', 3, 5], ['مبرد', 'تبريد', 'قطعة', 32, 48],
    ['بطارية 70 أمبير', 'كهرباء', 'قطعة', 38, 55], ['شمعات إشعال', 'كهرباء', 'طقم', 6, 10], ['لمبة أمامية', 'كهرباء', 'قطعة', 1.5, 3],
    ['مساحات زجاج', 'إكسسوارات', 'زوج', 3, 6], ['معطر سيارة', 'إكسسوارات', 'قطعة', 0.75, 1.75],
    ['زيت محرك سائب', 'زيوت', 'لتر', 3.2, 5.25, true], ['شحم', 'زيوت', 'كيلوغرام', 2.4, 4.5, true], ['خرطوم مياه', 'تبريد', 'متر', 1.1, 2.25, true],
  ].forEach(([name, category, unit, cost, price, fractional = false], i) => svc.createProduct(db, {
    sku: String(62510000 + i), name, category, unit, cost: cost * 1000, price: price * 1000, fractional, min_warehouse: 60000, min_shop: 8000,
  }));
  const products = db.prepare('SELECT id, fractional FROM products').all();
  const ids = products.map((p) => p.id);
  const all = (o) => svc.getOrder(db, admin, o).items;
  const held = (loc, pid) => db.prepare('SELECT qty FROM stock WHERE location_id=? AND product_id=?').get(loc, pid)?.qty ?? 0;
  const DAYS = 140;
  for (let d = DAYS; d >= 0; d--) {
    const at = (h) => {
      const t = new Date();
      if (d) { t.setDate(t.getDate() - d); t.setHours(h, rnd(0, 59), 0, 0); } else t.setMinutes(t.getMinutes() - (30 - h));
      return t.toISOString();
    };
    if (d % 30 === 20) svc.purchase(db, admin, { supplier: rnd(0, 1) ? 'شركة التوريدات الأولى' : 'مؤسسة قطع الغيار', items: ids.map((product_id) => ({ product_id, qty: rnd(150, 290) * 1000, cost: db.prepare('SELECT cost FROM products WHERE id=?').get(product_id).cost })) }, at(8));
    for (const [n, u] of shops.entries()) {
      if (d % 10 === 0 && d) {
        // يطلب المحل ما نقص فقط، ليعود إلى رصيد مناسب
        const need = ids.map((product_id) => ({ product_id, qty: Math.ceil((rnd(16, 26) * 1000 - held(u.location_id, product_id)) / 1000) * 1000 })).filter((i) => i.qty > 3000);
        if (need.length) {
          const { id } = svc.createOrder(db, u, { items: need }, at(9));
          const have = all(id).map((i) => ({ product_id: i.product_id, qty: Math.min(i.requested, i.available) }));
          if (have.some((i) => i.qty)) {
            svc.shipOrder(db, admin, id, { items: have }, at(10));
            svc.receiveOrder(db, u, id, { items: have }, at(12));
          } else svc.closeOrder(db, admin, id);
        }
      }
      for (let k = rnd(1, 3) + (n < 3 ? 1 : 0); k > 0; k--) {
        const { id: pid, fractional } = products[rnd(0, products.length - 1)];
        const q = held(u.location_id, pid);
        const qty = Math.min(q, fractional ? rnd(5, 140) * 50 : rnd(1, 7) * 1000);
        if (qty) svc.sell(db, u, { items: [{ product_id: pid, qty }], discount: rnd(1, 6) === 1 ? { type: 'percent', value: 5000 } : null }, at(rnd(13, 20)));
      }
    }
  }
  svc.createOrder(db, shops[1], { note: 'مطلوب قبل نهاية الأسبوع', items: ids.slice(0, 4).map((product_id) => ({ product_id, qty: 12000 })) });
  const { id } = svc.createOrder(db, shops[0], { items: ids.slice(4, 7).map((product_id) => ({ product_id, qty: 10000 })) });
  svc.shipOrder(db, admin, id, { items: all(id).map((i) => ({ product_id: i.product_id, qty: Math.min(i.requested, i.available) })) });
}
