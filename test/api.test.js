import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { init, demo } from '../server/seed.js';

let db, server, base, admin, shop1, shop2;
const client = (cookie = '') => async (method, path, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const login = async (username, password) => client((await client()('POST', 'login', { username, password })).cookie);
const stock = async (id) => (await admin('GET', 'products')).body.find((p) => p.id === id).stock;
const newProduct = async (sku, extra = {}) => (await admin('POST', 'products', { sku, name: `صنف ${sku}`, category: 'عام', unit: 'قطعة', cost: 1000, price: 2500, min_warehouse: 5, min_shop: 3, ...extra })).body.id;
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
  await admin('POST', 'purchases', { supplier: 'س', items: [{ product_id: id, qty: 100, cost: 1000 }] });
  const o = (await shop1('POST', 'orders', { items: [{ product_id: id, qty: 40 }] })).body.id;
  assert.equal((await shop1('POST', `orders/${o}/receive`, { items: [{ product_id: id, qty: 40 }] })).status, 409, 'لا استلام قبل الإرسال');
  assert.equal((await admin('POST', `orders/${o}/ship`, { items: [{ product_id: id, qty: 41 }] })).status, 400);
  assert.equal((await admin('POST', `orders/${o}/ship`, { items: [{ product_id: id, qty: 30 }] })).status, 200);
  assert.equal((await admin('POST', `orders/${o}/ship`, { items: [{ product_id: id, qty: 30 }] })).status, 409, 'لا إرسال مرتين');
  assert.deepEqual(await stock(id), { 1: 70 });
  assert.equal((await shop1('POST', `orders/${o}/receive`, { items: [{ product_id: id, qty: 28 }] })).status, 200);
  assert.deepEqual(await stock(id), { 1: 70, 2: 28 });
});

test('البيع لا يتجاوز الرصيد ولا يترك أثراً جزئياً', async () => {
  const a = await newProduct('B1'), b = await newProduct('B2');
  await supply(shop1, a, 10); await supply(shop1, b, 2);
  const count = () => db.prepare('SELECT COUNT(*) n FROM movements').get().n;
  const prior = count();
  assert.equal((await shop1('POST', 'sales', { items: [{ product_id: a, qty: 1 }, { product_id: b, qty: 3 }] })).status, 409);
  assert.equal(count(), prior);
  assert.equal((await stock(a))[2], 10);
  assert.equal((await shop1('POST', 'sales', { items: [{ product_id: a, qty: 1 }], total: 1 })).status, 409, 'السعر تغيّر');
  assert.equal((await shop1('POST', 'sales', { items: [{ product_id: a, qty: 4 }], total: 10000 })).body.total, 10000);
  assert.equal((await stock(a))[2], 6);
});

test('المرتجع يعيد الكمية ولا يتجاوز المباع، ويُطرح من التقرير', async () => {
  const id = await newProduct('C');
  await supply(shop2, id, 10);
  const s = (await shop2('POST', 'sales', { items: [{ product_id: id, qty: 5 }] })).body.id;
  const back = (qty) => shop2('POST', `sales/${s}/return`, { items: [{ product_id: id, qty }] });
  assert.equal((await back(2)).status, 200);
  assert.equal((await back(4)).status, 400);
  assert.equal((await stock(id))[3], 7);
  const row = (await admin('GET', 'reports')).body.products.find((p) => p.id === id);
  assert.deepEqual([row.qty, row.revenue, row.profit], [3, 7500, 4500]);
});

test('متوسط التكلفة المرجّح يشمل البضاعة في الطريق', async () => {
  const id = await newProduct('D', { cost: 0 });
  await admin('POST', 'purchases', { supplier: 'س', items: [{ product_id: id, qty: 10, cost: 1000 }] });
  const items = [{ product_id: id, qty: 10 }];
  const o = (await shop1('POST', 'orders', { items })).body.id;
  await admin('POST', `orders/${o}/ship`, { items });
  await admin('POST', 'purchases', { supplier: 'س', items: [{ product_id: id, qty: 30, cost: 2000 }] });
  assert.equal(db.prepare('SELECT cost FROM products WHERE id=?').get(id).cost, 1750);
});

test('كل محل معزول عن غيره ولا يرى التكلفة', async () => {
  const id = await newProduct('E');
  await supply(shop1, id, 5);
  const s = (await shop1('POST', 'sales', { items: [{ product_id: id, qty: 1 }] })).body.id;
  assert.equal((await shop2('GET', `sales/${s}`)).status, 404);
  assert.equal((await shop2('POST', `sales/${s}/return`, { items: [{ product_id: id, qty: 1 }] })).status, 404);
  assert.ok((await shop2('GET', 'movements?location=2')).body.every((m) => m.location === 'فرع 3'));
  const o = (await shop2('POST', 'orders', { location_id: 2, items: [{ product_id: id, qty: 1 }] })).body.id;
  assert.equal(db.prepare('SELECT location_id FROM orders WHERE id=?').get(o).location_id, 3);
  for (const [m, p, b] of [['POST', 'purchases', {}], ['POST', 'adjust', {}], ['POST', 'products', {}], ['PUT', 'shops/2', {}], ['PUT', 'settings', {}], ['POST', `orders/${o}/ship`, {}], ['GET', 'shops'], ['GET', 'purchases']]) assert.equal((await shop1(m, p, b)).status, 403, p);
  for (const p of ['products', 'movements', 'reports', `sales/${s}`, 'dashboard']) assert.doesNotMatch(JSON.stringify((await shop1('GET', p)).body), /"(unit_)?cost"|"profit"/, p);
  assert.equal((await client()('GET', 'products')).status, 401);
});

test('الجرد يسجّل الفرق، والأرصدة تساوي مجموع الحركات', async () => {
  const id = await newProduct('F');
  await supply(shop1, id, 8);
  assert.equal((await admin('POST', 'adjust', { location_id: 2, product_id: id, counted: 6, note: 'تلف' })).body.diff, -2);
  const bad = db.prepare(`SELECT s.* FROM stock s WHERE s.qty <> (SELECT COALESCE(SUM(qty),0) FROM movements m WHERE m.location_id=s.location_id AND m.product_id=s.product_id)`).all();
  assert.deepEqual(bad, []);
});

test('يرفض المدخلات غير الصالحة', async () => {
  const id = await newProduct('G');
  for (const qty of [0, -1, 1.5, '2', null, 1e12]) assert.equal((await shop1('POST', 'orders', { items: [{ product_id: id, qty }] })).status, 400, String(qty));
  assert.equal((await shop1('POST', 'orders', { items: [{ product_id: id, qty: 1 }, { product_id: id, qty: 1 }] })).status, 400);
  assert.equal((await shop1('POST', 'orders', { items: [null] })).status, 400);
  assert.equal((await admin('POST', 'products', { sku: 'G', name: 'x', category: 'x', unit: 'x', cost: 0, price: 0, min_warehouse: 0, min_shop: 0 })).status, 409);
  assert.equal((await admin('GET', 'reports?from=zzz')).status, 400);
});

test('الدخول: الحساب بلا كلمة مرور مغلق، والمحاولات المتكررة تُوقف', async () => {
  assert.equal((await client()('POST', 'login', { username: 'shop9', password: '' })).status, 401);
  for (let i = 0; i < 10; i++) await client()('POST', 'login', { username: 'shop8', password: 'x' });
  assert.equal((await client()('POST', 'login', { username: 'shop8', password: 'x' })).status, 429);
});

test('بيانات العرض التجريبي متسقة', () => {
  const d = openDb(':memory:');
  demo(d);
  assert.ok(d.prepare('SELECT COUNT(*) n FROM sales').get().n > 500);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM stock s WHERE qty <> (SELECT COALESCE(SUM(qty),0) FROM movements m WHERE m.location_id=s.location_id AND m.product_id=s.product_id)').get().n, 0);
});
