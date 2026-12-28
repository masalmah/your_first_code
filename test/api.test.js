import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { invoice } from '../public/calc.js';
import { init, demo } from '../server/seed.js';

let db, server, base, admin, shop1, shop2;
const client = (cookie = '') => async (method, path, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const login = async (username, password) => client((await client()('POST', 'login', { username, password })).cookie);
const stock = async (id) => (await admin('GET', 'products')).body.find((p) => p.id === id).stock;
const newProduct = async (sku, extra = {}) => (await admin('POST', 'products', { sku, name: `صنف ${sku}`, category: 'عام', unit: 'قطعة', cost: 1000, price: 2500, min_warehouse: 5000, min_shop: 3000, fractional: false, ...extra })).body.id;
/** يوصل بضاعة إلى المحل عبر الدورة الكاملة. */
async function supply(shop, id, qty) {
  await admin('POST', 'purchases', { supplier: 'س', items: [{ product_id: id, qty, cost: 1000 }] });
  const items = [{ product_id: id, qty }];
  const o = (await shop('POST', 'orders', { items })).body.id;
  assert.equal((await admin('POST', `orders/${o}/ship`, { items })).status, 200);
  assert.equal((await shop('POST', `orders/${o}/receive`, { items })).status, 200);
}

before(async () => {
  db = openDb(':memory:');
  init(db, 'admin-pass');
  server = createApp(db).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = await login('admin', 'admin-pass');
  for (const id of [2, 3]) assert.equal((await admin('PUT', `shops/${id}`, { name: `فرع ${id}`, phone: '', password: 'shop-pass' })).status, 200);
  shop1 = await login('shop1', 'shop-pass');
  shop2 = await login('shop2', 'shop-pass');
});
after(() => server.close());

test('دورة التزويد: شراء ثم طلب ثم إرسال ثم استلام ناقص', async () => {
  const id = await newProduct('A');
  await admin('POST', 'purchases', { supplier: 'س', items: [{ product_id: id, qty: 100000, cost: 1000 }] });
  const o = (await shop1('POST', 'orders', { items: [{ product_id: id, qty: 40000 }] })).body.id;
  assert.equal((await shop1('POST', `orders/${o}/receive`, { items: [{ product_id: id, qty: 40000 }] })).status, 409, 'لا استلام قبل الإرسال');
  assert.equal((await admin('POST', `orders/${o}/ship`, { items: [{ product_id: id, qty: 41000 }] })).status, 400);
  assert.equal((await admin('POST', `orders/${o}/ship`, { items: [{ product_id: id, qty: 30000 }] })).status, 200);
  assert.equal((await admin('POST', `orders/${o}/ship`, { items: [{ product_id: id, qty: 30000 }] })).status, 409, 'لا إرسال مرتين');
  assert.deepEqual(await stock(id), { 1: 70000 });
  assert.equal((await shop1('POST', `orders/${o}/receive`, { items: [{ product_id: id, qty: 28000 }] })).status, 200);
  assert.deepEqual(await stock(id), { 1: 70000, 2: 28000 });
});

test('البيع لا يتجاوز الرصيد ولا يترك أثراً جزئياً', async () => {
  const a = await newProduct('B1'), b = await newProduct('B2');
  await supply(shop1, a, 10000); await supply(shop1, b, 2000);
  const count = () => db.prepare('SELECT COUNT(*) n FROM movements').get().n;
  const prior = count();
  assert.equal((await shop1('POST', 'sales', { items: [{ product_id: a, qty: 1000 }, { product_id: b, qty: 3000 }] })).status, 409);
  assert.equal(count(), prior);
  assert.equal((await stock(a))[2], 10000);
  assert.equal((await shop1('POST', 'sales', { items: [{ product_id: a, qty: 1000 }], total: 1 })).status, 409, 'السعر تغيّر');
  assert.equal((await shop1('POST', 'sales', { items: [{ product_id: a, qty: 4000 }], total: 10000 })).body.total, 10000);
  assert.equal((await stock(a))[2], 6000);
});

test('المرتجع يعيد الكمية ولا يتجاوز المباع، ويُطرح من التقرير', async () => {
  const id = await newProduct('C');
  await supply(shop2, id, 10000);
  const s = (await shop2('POST', 'sales', { items: [{ product_id: id, qty: 5000 }] })).body.id;
  const back = (qty) => shop2('POST', `sales/${s}/return`, { items: [{ product_id: id, qty }] });
  assert.equal((await back(2000)).status, 200);
  assert.equal((await back(4000)).status, 400);
  assert.equal((await stock(id))[3], 7000);
  const row = (await admin('GET', 'reports')).body.products.find((p) => p.id === id);
  assert.deepEqual([row.qty, row.revenue, row.profit], [3000, 7500, 4500]);
});

test('متوسط التكلفة المرجّح يشمل البضاعة في الطريق', async () => {
  const id = await newProduct('D', { cost: 0 });
  await admin('POST', 'purchases', { supplier: 'س', items: [{ product_id: id, qty: 10000, cost: 1000 }] });
  const items = [{ product_id: id, qty: 10000 }];
  const o = (await shop1('POST', 'orders', { items })).body.id;
  await admin('POST', `orders/${o}/ship`, { items });
  await admin('POST', 'purchases', { supplier: 'س', items: [{ product_id: id, qty: 30000, cost: 2000 }] });
  assert.equal(db.prepare('SELECT cost FROM products WHERE id=?').get(id).cost, 1750);
});

test('كل محل معزول عن غيره ولا يرى التكلفة', async () => {
  const id = await newProduct('E');
  await supply(shop1, id, 5000);
  const s = (await shop1('POST', 'sales', { items: [{ product_id: id, qty: 1000 }] })).body.id;
  assert.equal((await shop2('GET', `sales/${s}`)).status, 404);
  assert.equal((await shop2('POST', `sales/${s}/return`, { items: [{ product_id: id, qty: 1000 }] })).status, 404);
  assert.ok((await shop2('GET', 'movements?location=2')).body.every((m) => m.location === 'فرع 3'));
  const o = (await shop2('POST', 'orders', { location_id: 2, items: [{ product_id: id, qty: 1000 }] })).body.id;
  assert.equal(db.prepare('SELECT location_id FROM orders WHERE id=?').get(o).location_id, 3);
  for (const [m, p, b] of [['POST', 'purchases', {}], ['POST', 'adjust', {}], ['POST', 'products', {}], ['PUT', 'shops/2', {}], ['PUT', 'settings', {}], ['POST', `orders/${o}/ship`, {}], ['GET', 'shops'], ['GET', 'purchases']]) assert.equal((await shop1(m, p, b)).status, 403, p);
  for (const p of ['products', 'movements', 'reports', `sales/${s}`, 'dashboard']) assert.doesNotMatch(JSON.stringify((await shop1('GET', p)).body), /"(unit_)?cost"|"profit"/, p);
  assert.equal((await client()('GET', 'products')).status, 401);
});

test('الجرد يسجّل الفرق، والأرصدة تساوي مجموع الحركات', async () => {
  const id = await newProduct('F');
  await supply(shop1, id, 8000);
  assert.equal((await admin('POST', 'adjust', { location_id: 2, product_id: id, counted: 6000, note: 'تلف' })).body.diff, -2000);
  const bad = db.prepare(`SELECT s.* FROM stock s WHERE s.qty <> (SELECT COALESCE(SUM(qty),0) FROM movements m WHERE m.location_id=s.location_id AND m.product_id=s.product_id)`).all();
  assert.deepEqual(bad, []);
});

test('النسخة الاحتياطية للمدير فقط، وقابلة للفتح وكاملة', async () => {
  assert.equal((await shop1('GET', 'backup')).status, 403);
  const { cookie } = await client()('POST', 'login', { username: 'admin', password: 'admin-pass' });
  const r = await fetch(`${base}/api/backup`, { headers: { cookie } });
  assert.match(r.headers.get('content-disposition'), /attachment/);
  const dir = mkdtempSync(join(tmpdir(), 'bk-')), file = join(dir, 'b.db');
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  const copy = openDb(file), count = (d) => d.prepare('SELECT COUNT(*) n FROM movements').get().n;
  assert.ok(count(db) > 0);
  assert.equal(count(copy), count(db));
  copy.close();
  rmSync(dir, { recursive: true });
});

test('يرفض المدخلات غير الصالحة', async () => {
  const id = await newProduct('G');
  for (const qty of [0, -1000, 1500, 0.5, '2', null, 1e12]) assert.equal((await shop1('POST', 'orders', { items: [{ product_id: id, qty }] })).status, 400, String(qty));
  assert.equal((await shop1('POST', 'orders', { items: [{ product_id: id, qty: 1000 }, { product_id: id, qty: 1000 }] })).status, 400);
  assert.equal((await shop1('POST', 'orders', { items: [null] })).status, 400);
  assert.equal((await admin('POST', 'products', { sku: 'G', name: 'x', category: 'x', unit: 'x', cost: 0, price: 0, min_warehouse: 0, min_shop: 0, fractional: false })).status, 409);
  assert.equal((await admin('GET', 'reports?from=zzz')).status, 400);
});

test('الدخول: الحساب بلا كلمة مرور مغلق، والمحاولات المتكررة تُوقف', async () => {
  assert.equal((await client()('POST', 'login', { username: 'shop9', password: '' })).status, 401);
  for (let i = 0; i < 10; i++) await client()('POST', 'login', { username: 'shop8', password: 'x' });
  assert.equal((await client()('POST', 'login', { username: 'shop8', password: 'x' })).status, 429);
});

const setTax = async (tax_rate, tax_inclusive, max_discount = 20000, extra = {}) => assert.equal((await admin('PUT', 'settings', { company: 'س', currency: 'دينار', tax_id: '', tax_on: true, discount_on: true, tax_name: 'أ', tax_name2: 'ب', tax_rate, tax_rate2: 0, tax_inclusive, max_discount, ...extra })).status, 200);

test('ضريبة مضافة مع خصم ونسبة خاصة وإعفاء، والمرتجع يعيد المدفوع بالضبط', async () => {
  await setTax(16000, false);
  const a = await newProduct('T1', { price: 10000 }), b = await newProduct('T2', { price: 10000, tax_rate: 0 }), c = await newProduct('T3', { price: 10000, tax_rate: 5000 });
  for (const id of [a, b, c]) await supply(shop2, id, 3000);
  const items = [a, b, c].map((product_id) => ({ product_id, qty: 3000 }));
  // 90 - 10% = 81؛ لكل صنف 27؛ الضريبة 4.32 + 0 + 1.35
  const { id, total } = (await shop2('POST', 'sales', { items, discount: { type: 'percent', value: 10000 } })).body;
  assert.equal(total, 86670);
  const s = (await shop2('GET', `sales/${id}`)).body;
  assert.deepEqual([s.gross, s.discount, s.tax], [90000, 9000, 5670]);
  const row = async () => (await admin('GET', 'reports')).body.products.find((p) => p.id === a);
  let r = await row();
  assert.deepEqual([r.discount, r.revenue, r.tax1, r.profit], [3000, 27000, 4320, 24000]);
  for (let i = 0; i < 3; i++) assert.equal((await shop2('POST', `sales/${id}/return`, { items: [{ product_id: a, qty: 1000 }] })).status, 200);
  r = await row();
  assert.deepEqual([r.discount, r.revenue, r.tax1, r.profit], [0, 0, 0, 0]);
  assert.equal((await shop2('GET', `sales/${id}`)).body.items.find((i) => i.product_id === a).refunded, 31320);
});

test('ضريبة مشمولة: الزبون يدفع السعر المعلن والربح دون الضريبة', async () => {
  await setTax(16000, true);
  const id = await newProduct('T4', { price: 11600 });
  await supply(shop1, id, 1000);
  const s = (await shop1('POST', 'sales', { items: [{ product_id: id, qty: 1000 }], total: 11600 })).body;
  assert.equal((await shop1('GET', `sales/${s.id}`)).body.tax, 1600);
  const r = (await admin('GET', 'reports')).body.products.find((p) => p.id === id);
  assert.deepEqual([r.revenue, r.profit], [10000, 9000]);
});

test('حدود الخصم', async () => {
  await setTax(0, true, 20000);
  const id = await newProduct('T5', { price: 10000 });
  await supply(shop1, id, 5000);
  const sell = async (type, value) => shop1('POST', 'sales', { items: [{ product_id: id, qty: 1000 }], discount: { type, value } });
  assert.equal((await sell('percent', 20001)).status, 400);
  assert.equal((await sell('amount', 2001)).status, 400);
  assert.equal((await sell('amount', -1)).status, 400);
  assert.equal((await sell('x', 1)).status, 400);
  assert.equal((await sell('amount', 2000)).body.total, 8000);
  assert.equal((await sell('percent', 20000)).body.total, 8000);
});

test('الضريبة والخصومات اختيارية: عند إيقافها يُباع بالسعر كما هو', async () => {
  const id = await newProduct('T6', { price: 10000, tax_rate: 5000 });
  await supply(shop1, id, 5000);
  const items = [{ product_id: id, qty: 1000 }];
  await setTax(16000, false, 20000, { tax_on: false, discount_on: false });
  assert.equal((await shop1('POST', 'sales', { items })).body.total, 10000);
  assert.equal((await shop1('POST', 'sales', { items, discount: { type: 'percent', value: 1000 } })).status, 400);
  await setTax(16000, false, 20000, { tax_on: false });
  assert.equal((await shop1('POST', 'sales', { items, discount: { type: 'percent', value: 10000 } })).body.total, 9000);
  await setTax(16000, false, 20000, { discount_on: false });
  assert.equal((await shop1('POST', 'sales', { items })).body.total, 10500);
  await setTax(0, false, 0, { tax_on: false, discount_on: false });
});

test('ضريبة ولاية 10.5% وبلدية 1%', async () => {
  await setTax(10500, false, 0, { tax_rate2: 1000 });
  const a = await newProduct('P1', { price: 100000 }), food = await newProduct('P2', { price: 100000, tax_rate: 0 }), free = await newProduct('P3', { price: 100000, tax_rate: 0, tax_rate2: 0 });
  for (const id of [a, food, free]) await supply(shop1, id, 1000);
  const one = async (id) => { const s = (await shop1('POST', 'sales', { items: [{ product_id: id, qty: 1000 }] })).body.id; return (await shop1('GET', `sales/${s}`)).body; };
  const s = await one(a);
  assert.deepEqual([s.total, s.tax - s.tax2, s.tax2], [111500, 10500, 1000]);
  assert.equal((await one(food)).total, 101000);
  assert.equal((await one(free)).total, 100000);
  const r = (await admin('GET', 'reports')).body.products.find((p) => p.id === a);
  assert.deepEqual([r.revenue, r.tax1, r.tax2], [100000, 10500, 1000]);
  await setTax(0, false, 0, { tax_on: false, discount_on: false });
  // عشرة بنود بـ 0.40: البلدية 0.04 على الفاتورة، ولو قُرّبت لكل بند لصارت صفراً
  const v = invoice(Array(10).fill({ qty: 1000, price: 400, rate: 10500, rate2: 1000 }), null, false);
  assert.deepEqual([v.tax - v.tax2, v.tax2, v.total], [420, 40, 4460]);
  const inc = invoice([{ qty: 1000, price: 111500, rate: 10500, rate2: 1000 }], null, true);
  assert.deepEqual([inc.total, inc.tax - inc.tax2, inc.tax2], [111500, 10500, 1000]);
});

test('مجموع البنود يساوي الفاتورة دائماً ولا قيمة سالبة', () => {
  let s = 1;
  const rnd = (n) => { s = (s * 48271) % 2147483647; return s % n; };
  for (let k = 0; k < 5000; k++) {
    const lines = Array.from({ length: 1 + rnd(6) }, () => ({ qty: 1 + rnd(5000), price: rnd(20000), rate: [0, 5000, 10500][rnd(3)], rate2: [0, 1000][rnd(2)] }));
    const v = invoice(lines, { type: k % 2 ? 'percent' : 'amount', value: rnd(1e5) }, k % 3 === 0);
    const sum = (f) => v.rows.reduce((a, r) => a + r[f], 0);
    assert.deepEqual([sum('gross'), sum('discount'), sum('tax'), sum('tax2'), sum('amount')], [v.gross, v.discount, v.tax, v.tax2, v.total]);
    for (const r of v.rows) assert.ok(r.discount >= 0 && r.amount >= 0 && r.tax >= 0 && Object.values(r).every(Number.isInteger));
  }
});

test('بيانات العرض التجريبي متسقة', () => {
  const d = openDb(':memory:');
  demo(d);
  assert.ok(d.prepare('SELECT COUNT(*) n FROM sales').get().n > 500);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM stock s WHERE qty <> (SELECT COALESCE(SUM(qty),0) FROM movements m WHERE m.location_id=s.location_id AND m.product_id=s.product_id)').get().n, 0);
});

test('الأصناف بالوزن: كسور وتقريب ومرتجع على دفعات', async () => {
  const id = await newProduct('W', { unit: 'كيلوغرام', fractional: true, price: 4500 });
  await supply(shop1, id, 2500);
  const sale = (await shop1('POST', 'sales', { items: [{ product_id: id, qty: 333 }], total: 1500 })).body; // 0.333 × 4.5 = 1.4985
  assert.equal(sale.total, 1500);
  assert.equal((await stock(id))[2], 2167);
  for (const qty of [111, 111, 111]) assert.equal((await shop1('POST', `sales/${sale.id}/return`, { items: [{ product_id: id, qty }] })).status, 200);
  const row = (await admin('GET', 'reports')).body.products.find((p) => p.id === id);
  assert.deepEqual([row.qty, row.revenue, row.profit], [0, 0, 0]);
  assert.equal((await shop1('POST', 'sales', { items: [{ product_id: id, qty: 2501 }] })).status, 409);
});

test('الصنف المعدود يرفض الكسور، والوحدة تثبت بعد أول حركة', async () => {
  const base = { sku: 'U', name: 'و', category: 'عام', unit: 'قطعة', price: 1000, min_warehouse: 0, min_shop: 0, fractional: false };
  const id = await newProduct('U');
  const put = (x) => admin('PUT', `products/${id}`, { ...base, ...x });
  assert.equal((await put({ min_shop: 1500 })).status, 400);
  assert.equal((await put({ unit: 'علبة' })).status, 200);
  assert.equal((await admin('POST', 'purchases', { supplier: 'س', items: [{ product_id: id, qty: 1500, cost: 1 }] })).status, 400);
  await supply(shop1, id, 5000);
  assert.equal((await shop1('POST', 'sales', { items: [{ product_id: id, qty: 500 }] })).status, 400);
  assert.equal((await admin('POST', 'adjust', { location_id: 2, product_id: id, counted: 1500, note: 'x' })).status, 400);
  assert.equal((await put({ unit: 'كيلوغرام', fractional: true })).status, 409);
  assert.equal((await put({ unit: 'علبة', fractional: true })).status, 200);
  assert.equal((await put({ unit: 'علبة' })).status, 409);
});
