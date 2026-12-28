import { tx, WAREHOUSE } from './db.js';
import { invoice, lineAmount, share } from '../public/calc.js';

export class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (m, s) => { throw new AppError(m, s); };

const MAX_QTY = 1e9; // مليون وحدة
const MAX_MONEY = 1e11; // مئة مليون من العملة
export function int(v, label, min = 0, max = MAX_QTY) {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) fail(`${label}: قيمة غير صالحة`);
  return v;
}
export function text(v, label, { max = 120, required = true } = {}) {
  const s = v == null ? '' : typeof v === 'string' ? v.trim() : fail(`${label}: قيمة غير صالحة`);
  if (required && !s) fail(`${label}: حقل مطلوب`);
  if (s.length > max) fail(`${label}: النص طويل جداً`);
  return s;
}
function lines(items, minQty = 1) {
  if (!Array.isArray(items) || !items.length) fail('أضف صنفاً واحداً على الأقل');
  if (items.length > 500) fail('عدد الأصناف كبير جداً');
  const seen = new Set();
  for (const i of items) {
    int(i?.product_id, 'الصنف', 1);
    int(i.qty, 'الكمية', minQty);
    if (seen.has(i.product_id)) fail('الصنف مكرر في القائمة');
    seen.add(i.product_id);
  }
  return items;
}
const wholeOnly = (p, qty) => { if (!p.fractional && qty % 1000) fail(`«${p.name}» يُحسب بالعدد الصحيح (${p.unit})`); };
const affordable = (v) => (v > 1e14 ? fail('المبلغ كبير جداً') : v);

const DEFAULTS = { company: '', currency: '', tax_id: '', tax_on: '0', discount_on: '0', tax_name: 'ضريبة الولاية', tax_rate: '10500', tax_name2: 'ضريبة البلدية', tax_rate2: '1000', tax_inclusive: '0', max_discount: '10000' };
export const settings = (db) => ({ ...DEFAULTS, ...Object.fromEntries(db.prepare('SELECT * FROM settings').all().map((r) => [r.key, r.value])) });
export function saveSettings(db, b) {
  const flag = (v, label) => (typeof v === 'boolean' ? Number(v) : fail(`${label}: قيمة غير صالحة`));
  const values = {
    tax_on: flag(b.tax_on, 'تفعيل الضريبة'), discount_on: flag(b.discount_on, 'تفعيل الخصومات'),
    company: text(b.company, 'اسم الشركة'), currency: text(b.currency, 'العملة', { max: 30 }), tax_id: text(b.tax_id, 'الرقم الضريبي', { max: 40, required: false }),
    tax_name: text(b.tax_name, 'اسم الضريبة الأولى', { max: 40 }), tax_rate: int(b.tax_rate, 'نسبة الضريبة', 0, 1e5),
    tax_name2: text(b.tax_name2, 'اسم الضريبة الثانية', { max: 40 }), tax_rate2: int(b.tax_rate2, 'نسبة الضريبة', 0, 1e5), max_discount: int(b.max_discount, 'أقصى خصم', 0, 1e5),
    tax_inclusive: flag(b.tax_inclusive, 'شمول الضريبة'),
  };
  tx(db, () => {
    const put = db.prepare('INSERT INTO settings VALUES (?,?) ON CONFLICT DO UPDATE SET value=excluded.value');
    for (const [k, v] of Object.entries(values)) put.run(k, String(v));
  });
}
const now = () => new Date().toISOString();

export function getProduct(db, id) {
  return db.prepare('SELECT * FROM products WHERE id=?').get(id) || fail('الصنف غير موجود', 404);
}
function activeProduct(db, id) {
  const p = getProduct(db, id);
  if (!p.active) fail(`الصنف «${p.name}» موقوف`);
  return p;
}
export function shop(db, id) {
  const l = db.prepare("SELECT * FROM locations WHERE id=? AND kind='shop'").get(int(id, 'المحل', 1));
  return l || fail('المحل غير موجود', 404);
}
const qtyAt = (db, loc, pid) => db.prepare('SELECT qty FROM stock WHERE location_id=? AND product_id=?').get(loc, pid)?.qty ?? 0;

/** نقطة التغيير الوحيدة للمخزون: كل تعديل على الرصيد يترك حركة مقابلة. */
function move(db, { ts, type, loc, product, qty, cost = product.cost, price = product.price, ref = '', note = '', amount = 0, tax = 0, tax2 = 0, discount = 0, user }) {
  wholeOnly(product, qty);
  const next = qtyAt(db, loc, product.id) + qty;
  if (next < 0) fail(`الكمية المتوفرة من «${product.name}» لا تكفي (المتوفر ${(next - qty) / 1000} ${product.unit})`, 409);
  db.prepare('INSERT INTO stock VALUES (?,?,?) ON CONFLICT DO UPDATE SET qty=excluded.qty').run(loc, product.id, next);
  if (qty) db.prepare(`INSERT INTO movements (ts,type,location_id,product_id,qty,unit_cost,unit_price,amount,tax,tax2,discount,ref,note,user_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(ts, type, loc, product.id, qty, cost, price, amount, tax, tax2, discount, ref, note, user.id);
}

function productFields(b) {
  if (typeof b.fractional !== 'boolean') fail('حدّد هل تقبل الوحدة الكسور');
  if (!b.fractional && (b.min_warehouse % 1000 || b.min_shop % 1000)) fail('الحد الأدنى يجب أن يكون عدداً صحيحاً لهذه الوحدة');
  return [
    text(b.sku, 'الرمز', { max: 60 }), text(b.name, 'اسم الصنف'), text(b.category, 'التصنيف', { max: 60 }),
    text(b.unit, 'الوحدة', { max: 30 }), int(b.price, 'سعر البيع', 0, MAX_MONEY),
    int(b.min_warehouse, 'حد المستودع'), int(b.min_shop, 'حد المحل'), Number(b.fractional),
    ...[b.tax_rate, b.tax_rate2].map((r) => (r == null ? null : int(r, 'نسبة الضريبة', 0, 1e5))),
  ];
}
const uniqueSku = (db, sku, id = 0) => {
  if (db.prepare('SELECT 1 FROM products WHERE sku=? AND id<>?').get(sku, id)) fail('رمز الصنف مستخدم من قبل', 409);
};
export function createProduct(db, b) {
  const f = productFields(b);
  const cost = int(b.cost, 'التكلفة', 0, MAX_MONEY);
  return tx(db, () => {
    uniqueSku(db, f[0]);
    const id = Number(db.prepare(`INSERT INTO products (sku,name,category,unit,price,min_warehouse,min_shop,fractional,tax_rate,tax_rate2,cost)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(...f, cost).lastInsertRowid);
    db.prepare('INSERT INTO stock VALUES (?,?,0)').run(WAREHOUSE, id);
    return { id };
  });
}
/** التكلفة لا تُعدّل يدوياً بعد الإنشاء: يحسبها النظام من المشتريات. */
export function updateProduct(db, id, b) {
  const f = productFields(b);
  return tx(db, () => {
    const old = getProduct(db, id);
    const used = db.prepare('SELECT 1 FROM movements WHERE product_id=?1 UNION ALL SELECT 1 FROM order_items WHERE product_id=?1 LIMIT 1').get(id);
    if (used && old.unit !== f[3]) fail('لا يمكن تغيير وحدة صنف له حركات مسجّلة؛ أوقفه وأضف صنفاً جديداً بالوحدة الصحيحة', 409);
    if (used && old.fractional && !b.fractional) fail('لا يمكن إلغاء الكسور لصنف له حركات مسجّلة', 409);
    uniqueSku(db, f[0], id);
    db.prepare('UPDATE products SET sku=?,name=?,category=?,unit=?,price=?,min_warehouse=?,min_shop=?,fractional=?,tax_rate=?,tax_rate2=?,active=? WHERE id=?')
      .run(...f, b.active === false ? 0 : 1, id);
    return { id };
  });
}

export function purchase(db, user, b, ts = now()) {
  const items = lines(b.items);
  const supplier = text(b.supplier, 'المورّد');
  for (const i of items) int(i.cost, 'التكلفة', 0, MAX_MONEY);
  return tx(db, () => {
    const total = items.reduce((s, i) => s + affordable(lineAmount(i.qty, i.cost)), 0);
    const id = Number(db.prepare('INSERT INTO purchases (ts,supplier,total,user_id) VALUES (?,?,?,?)')
      .run(ts, supplier, total, user.id).lastInsertRowid);
    for (const i of items) {
      const p = activeProduct(db, i.product_id);
      // متوسط تكلفة مرجّح على كل ما نملكه، بما فيه البضاعة التي في الطريق
      const held = db.prepare(`SELECT
        (SELECT COALESCE(SUM(qty),0) FROM stock WHERE product_id=?1) +
        (SELECT COALESCE(SUM(oi.shipped),0) FROM order_items oi JOIN orders o ON o.id=oi.order_id
          WHERE oi.product_id=?1 AND o.status='shipped') AS q`).get(p.id).q;
      const cost = Math.round((held * p.cost + i.qty * i.cost) / (held + i.qty));
      db.prepare('UPDATE products SET cost=? WHERE id=?').run(cost, p.id);
      move(db, { ts, type: 'purchase', loc: WAREHOUSE, product: p, qty: i.qty, cost: i.cost, ref: `P-${id}`, note: supplier, user });
    }
    return { id };
  });
}

export function createOrder(db, user, b, ts = now()) {
  const loc = user.role === 'admin' ? shop(db, b.location_id).id : user.location_id;
  const items = lines(b.items);
  const note = text(b.note, 'الملاحظة', { max: 300, required: false });
  return tx(db, () => {
    const id = Number(db.prepare("INSERT INTO orders (location_id,status,created,note,user_id) VALUES (?,'pending',?,?,?)")
      .run(loc, ts, note, user.id).lastInsertRowid);
    for (const i of items) {
      wholeOnly(activeProduct(db, i.product_id), i.qty);
      db.prepare('INSERT INTO order_items (order_id,product_id,requested) VALUES (?,?,?)').run(id, i.product_id, i.qty);
    }
    return { id };
  });
}
export function getOrder(db, user, id) {
  const o = db.prepare('SELECT o.*, l.name AS location FROM orders o JOIN locations l ON l.id=o.location_id WHERE o.id=?').get(id);
  if (!o || (user.role !== 'admin' && o.location_id !== user.location_id)) fail('الطلب غير موجود', 404);
  o.items = db.prepare(`SELECT i.*, p.name, p.sku, p.unit, p.fractional,
    (SELECT qty FROM stock WHERE location_id=${WAREHOUSE} AND product_id=p.id) AS available
    FROM order_items i JOIN products p ON p.id=i.product_id WHERE order_id=? ORDER BY p.name`).all(id);
  return o;
}
function expectStatus(o, status) {
  if (o.status !== status) fail('تغيّرت حالة الطلب، حدّث الصفحة', 409);
}
function quantities(order, items, capKey) {
  const given = new Map(lines(items, 0).map((i) => [i.product_id, i.qty]));
  return order.items.map((i) => {
    if (!given.has(i.product_id)) fail(`حدّد كمية «${i.name}»`);
    const qty = given.get(i.product_id);
    if (qty > i[capKey]) fail(`كمية «${i.name}» أكبر من ${i[capKey] / 1000}`);
    return { ...i, qty };
  });
}
export function shipOrder(db, user, id, b, ts = now()) {
  return tx(db, () => {
    const o = getOrder(db, user, id);
    expectStatus(o, 'pending');
    const items = quantities(o, b.items, 'requested');
    if (!items.some((i) => i.qty)) fail('لا توجد كميات للإرسال؛ ارفض الطلب بدلاً من ذلك');
    for (const i of items) {
      db.prepare('UPDATE order_items SET shipped=? WHERE order_id=? AND product_id=?').run(i.qty, id, i.product_id);
      move(db, { ts, type: 'transfer_out', loc: WAREHOUSE, product: getProduct(db, i.product_id), qty: -i.qty, ref: `T-${id}`, note: `إلى ${o.location}`, user });
    }
    db.prepare("UPDATE orders SET status='shipped', shipped=? WHERE id=?").run(ts, id);
    return { id };
  });
}
export function receiveOrder(db, user, id, b, ts = now()) {
  return tx(db, () => {
    const o = getOrder(db, user, id);
    expectStatus(o, 'shipped');
    for (const i of quantities(o, b.items, 'shipped')) {
      db.prepare('UPDATE order_items SET received=? WHERE order_id=? AND product_id=?').run(i.qty, id, i.product_id);
      if (i.shipped) move(db, { ts, type: 'transfer_in', loc: o.location_id, product: getProduct(db, i.product_id), qty: i.qty, ref: `T-${id}`, note: 'من المستودع', user });
    }
    db.prepare("UPDATE orders SET status='received', received=? WHERE id=?").run(ts, id);
    return { id };
  });
}
export function closeOrder(db, user, id) {
  return tx(db, () => {
    expectStatus(getOrder(db, user, id), 'pending');
    db.prepare('UPDATE orders SET status=? WHERE id=?').run(user.role === 'admin' ? 'rejected' : 'cancelled', id);
    return { id };
  });
}

function readDiscount(d) {
  if (d == null) return null;
  if (d.type !== 'percent' && d.type !== 'amount') fail('نوع الخصم غير صالح');
  return { type: d.type, value: int(d.value, 'الخصم', 0, d.type === 'percent' ? 1e5 : MAX_MONEY) };
}
export function sell(db, user, b, ts = now()) {
  const items = lines(b.items);
  const loc = user.location_id;
  const discount = readDiscount(b.discount);
  return tx(db, () => {
    const set = settings(db), max = Number(set.max_discount), inclusive = set.tax_inclusive === '1', taxOn = set.tax_on === '1';
    if (discount && set.discount_on !== '1') fail('الخصومات غير مفعّلة');
    const rows = items.map((i) => {
      const p = activeProduct(db, i.product_id);
      affordable(lineAmount(i.qty, p.price));
      return { p, qty: i.qty, price: p.price, rate: taxOn ? p.tax_rate ?? Number(set.tax_rate) : 0, rate2: taxOn ? p.tax_rate2 ?? Number(set.tax_rate2) : 0 };
    });
    const inv = invoice(rows, discount, inclusive), { total } = inv;
    if (discount?.type === 'amount' && discount.value > inv.gross) fail('الخصم أكبر من قيمة الفاتورة');
    if (discount && (discount.type === 'percent' ? discount.value > max : discount.value * 1e5 > inv.gross * max)) fail(`أقصى خصم مسموح ${max / 1000}%`);
    // لو تغيّر السعر بعد فتح الشاشة لا نسجّل مبلغاً غير الذي رآه البائع والزبون
    if (b.total !== undefined && b.total !== total) fail('تغيّرت الأسعار أو الضريبة، حدّث الصفحة وراجع الفاتورة', 409);
    const id = Number(db.prepare('INSERT INTO sales (location_id,ts,gross,discount,tax,tax2,inclusive,total,user_id) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(loc, ts, inv.gross, inv.discount, inv.tax, inv.tax2, Number(inclusive), total, user.id).lastInsertRowid);
    for (const [k, { p, qty, rate, rate2 }] of rows.entries()) {
      const { gross, discount: off, tax, tax2, amount } = inv.rows[k];
      move(db, { ts, type: 'sale', loc, product: p, qty: -qty, amount, tax, tax2, discount: off, ref: `S-${id}`, user });
      db.prepare('INSERT INTO sale_items (sale_id,product_id,qty,price,cost,amount,gross,discount,tax,tax2,tax_rate,tax_rate2) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, p.id, qty, p.price, p.cost, amount, gross, off, tax, tax2, rate, rate2);
    }
    return { id, total };
  });
}
export function getSale(db, user, id) {
  const s = db.prepare('SELECT s.*, l.name AS location, l.phone FROM sales s JOIN locations l ON l.id=s.location_id WHERE s.id=?').get(id);
  if (!s || (user.role !== 'admin' && s.location_id !== user.location_id)) fail('الفاتورة غير موجودة', 404);
  s.items = db.prepare(`SELECT i.product_id, i.qty, i.returned, i.price, i.amount, i.refunded, i.gross, p.name, p.unit, p.fractional FROM sale_items i
    JOIN products p ON p.id=i.product_id WHERE sale_id=? ORDER BY p.name`).all(id);
  return s;
}
export function returnSale(db, user, id, b, ts = now()) {
  const items = lines(b.items);
  return tx(db, () => {
    const s = getSale(db, user, id);
    for (const i of items) {
      const si = db.prepare('SELECT * FROM sale_items WHERE sale_id=? AND product_id=?').get(id, i.product_id) || fail('الصنف ليس في الفاتورة');
      if (i.qty > si.qty - si.returned) fail('كمية المرتجع أكبر من المباع');
      // نحسب المبلغ المسترد تراكمياً كي يساوي إرجاع البند كاملاً على دفعات ثمنه بالضبط
      const back = si.returned + i.qty;
      const refund = Math.max(0, share(si.amount, back, si.qty) - si.refunded);
      const undo = (v) => share(v, si.returned, si.qty) - share(v, back, si.qty);
      db.prepare('UPDATE sale_items SET returned=?, refunded=refunded+? WHERE sale_id=? AND product_id=?').run(back, refund, id, i.product_id);
      move(db, { ts, type: 'return', loc: s.location_id, product: getProduct(db, i.product_id), qty: i.qty, cost: si.cost, price: si.price, amount: -refund, tax: undo(si.tax), tax2: undo(si.tax2), discount: undo(si.discount), ref: `S-${id}`, user });
    }
    return { id };
  });
}

/** جرد: يُدخل المدير العدد الفعلي ويسجّل النظام الفرق. */
export function adjust(db, user, b, ts = now()) {
  const loc = int(b.location_id, 'الموقع', 1);
  if (!db.prepare('SELECT 1 FROM locations WHERE id=?').get(loc)) fail('الموقع غير موجود', 404);
  const counted = int(b.counted, 'العدد الفعلي');
  const note = text(b.note, 'السبب', { max: 300 });
  return tx(db, () => {
    const product = getProduct(db, int(b.product_id, 'الصنف', 1));
    const diff = counted - qtyAt(db, loc, product.id);
    move(db, { ts, type: 'adjust', loc, product, qty: diff, note, user });
    return { diff };
  });
}
