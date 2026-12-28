import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as svc from './service.js';
import * as query from './queries.js';
import { checkPassword, createSession, endSession, sessionUser, setPassword } from './auth.js';

const file = (n, type) => ({ type, body: readFileSync(new URL(`../public/${n}`, import.meta.url)) });
const STATIC = {
  '/': file('index.html', 'text/html; charset=utf-8'),
  '/app.js': file('app.js', 'text/javascript; charset=utf-8'),
  '/calc.js': file('calc.js', 'text/javascript; charset=utf-8'),
  '/style.css': file('style.css', 'text/css; charset=utf-8'),
};
const { AppError, text } = svc;

function password(v) {
  if (typeof v !== 'string' || v.length < 8 || v.length > 200) throw new AppError('كلمة المرور يجب ألا تقل عن 8 أحرف');
  return v;
}

/** نسخة كاملة ومتسقة من القاعدة والتطبيق يعمل. */
function snapshot(db) {
  const dir = mkdtempSync(join(tmpdir(), 'inventory-'));
  try {
    db.prepare('VACUUM INTO ?').run(join(dir, 'b.db'));
    return readFileSync(join(dir, 'b.db'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const routes = [
  ['GET', '/api/backup', 'admin', ({ db }) => snapshot(db)],
  ['GET', '/api/me', 'any', ({ db, user }) => ({
    user, settings: svc.settings(db), waiting: query.waiting(db, user),
    locations: db.prepare('SELECT id, name, kind FROM locations WHERE ?1 OR id=?2 ORDER BY id').all(user.role === 'admin' ? 1 : 0, user.location_id),
  })],
  ['POST', '/api/password', 'any', ({ db, user, body }) => {
    const { pass } = db.prepare('SELECT pass FROM users WHERE id=?').get(user.id);
    if (!checkPassword(String(body.current ?? ''), pass)) throw new AppError('كلمة المرور الحالية غير صحيحة');
    setPassword(db, user.id, password(body.password));
    return {};
  }],
  ['GET', '/api/dashboard', 'any', ({ db, user, q }) => query.dashboard(db, user, q)],
  ['GET', '/api/products', 'any', ({ db, user }) => query.products(db, user)],
  ['POST', '/api/products', 'admin', ({ db, body }) => svc.createProduct(db, body)],
  ['PUT', '/api/products/:id', 'admin', ({ db, id, body }) => svc.updateProduct(db, id, body)],
  ['GET', '/api/purchases', 'admin', ({ db }) => query.purchases(db)],
  ['POST', '/api/purchases', 'admin', ({ db, user, body }) => svc.purchase(db, user, body)],
  ['GET', '/api/orders', 'any', ({ db, user, q }) => query.orders(db, user, q)],
  ['POST', '/api/orders', 'any', ({ db, user, body }) => svc.createOrder(db, user, body)],
  ['GET', '/api/orders/:id', 'any', ({ db, user, id }) => svc.getOrder(db, user, id)],
  ['POST', '/api/orders/:id/ship', 'admin', ({ db, user, id, body }) => svc.shipOrder(db, user, id, body)],
  ['POST', '/api/orders/:id/receive', 'shop', ({ db, user, id, body }) => svc.receiveOrder(db, user, id, body)],
  ['POST', '/api/orders/:id/close', 'any', ({ db, user, id }) => svc.closeOrder(db, user, id)],
  ['GET', '/api/sales', 'any', ({ db, user, q }) => query.sales(db, user, q)],
  ['POST', '/api/sales', 'shop', ({ db, user, body }) => svc.sell(db, user, body)],
  ['GET', '/api/sales/:id', 'any', ({ db, user, id }) => svc.getSale(db, user, id)],
  ['POST', '/api/sales/:id/return', 'any', ({ db, user, id, body }) => svc.returnSale(db, user, id, body)],
  ['POST', '/api/adjust', 'admin', ({ db, user, body }) => svc.adjust(db, user, body)],
  ['GET', '/api/movements', 'any', ({ db, user, q }) => query.movements(db, user, q)],
  ['GET', '/api/alerts', 'any', ({ db, user, q }) => query.alerts(db, query.scope(user, q))],
  ['GET', '/api/reports', 'any', ({ db, user, q }) => query.reports(db, user, q)],
  ['GET', '/api/shops', 'admin', ({ db }) => db.prepare(`SELECT l.id, l.name, l.phone, u.username, u.pass IS NOT NULL AS enabled
    FROM locations l JOIN users u ON u.location_id=l.id AND u.role='shop' ORDER BY l.id`).all()],
  ['PUT', '/api/shops/:id', 'admin', ({ db, id, body }) => {
    svc.shop(db, id);
    const name = text(body.name, 'اسم المحل'), phone = text(body.phone, 'الهاتف', { max: 40, required: false });
    if (db.prepare('SELECT 1 FROM locations WHERE name=? AND id<>?').get(name, id)) throw new AppError('اسم المحل مستخدم من قبل', 409);
    if (body.password) password(body.password);
    db.prepare('UPDATE locations SET name=?, phone=? WHERE id=?').run(name, phone, id);
    if (body.password) setPassword(db, db.prepare("SELECT id FROM users WHERE location_id=? AND role='shop'").get(id).id, body.password);
    return {};
  }],
  ['PUT', '/api/settings', 'admin', ({ db, body }) => {
    svc.saveSettings(db, body);
    return {};
  }],
].map(([method, path, role, handler]) => ({ method, role, handler, re: new RegExp(`^${path.replace(':id', '(\\d{1,12})')}$`) }));

async function readBody(req) {
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new AppError('نوع الطلب غير مدعوم', 415);
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 1e6) throw new AppError('الطلب كبير جداً', 413);
    chunks.push(c);
  }
  let v;
  try { v = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { throw new AppError('بيانات غير صالحة'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new AppError('بيانات غير صالحة');
  return v;
}

export function createApp(db, { secureCookie = false } = {}) {
  const attempts = new Map();
  const cookie = (token, age) => `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secureCookie ? '; Secure' : ''}`;

  function login(req, body) {
    const username = String(body.username ?? '').trim().toLowerCase().slice(0, 60);
    const key = `${username}|${req.socket.remoteAddress}`;
    const t = Date.now();
    if (attempts.size > 5000) attempts.clear();
    const a = attempts.get(key)?.until > t ? attempts.get(key) : { n: 0, until: t + 15 * 60e3 };
    if (a.n >= 10) throw new AppError('محاولات كثيرة، حاول بعد 15 دقيقة', 429);
    const u = db.prepare('SELECT id, pass FROM users WHERE username=?').get(username);
    if (!checkPassword(String(body.password ?? '').slice(0, 200), u?.pass)) {
      attempts.set(key, { ...a, n: a.n + 1 });
      throw new AppError('اسم المستخدم أو كلمة المرور غير صحيحة', 401);
    }
    attempts.delete(key);
    return createSession(db, u.id);
  }

  return createServer(async (req, res) => {
    const headers = {
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    };
    const send = (status, data, extra = {}) => {
      res.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8', ...extra });
      res.end(JSON.stringify(data));
    };
    try {
      const url = new URL(req.url, 'http://x');
      const path = url.pathname;
      if (req.method === 'GET' && Object.hasOwn(STATIC, path)) {
        res.writeHead(200, { ...headers, 'Content-Type': STATIC[path].type });
        return res.end(STATIC[path].body);
      }
      const token = /(?:^|;\s*)sid=([0-9a-f]{64})/.exec(req.headers.cookie || '')?.[1];
      const body = req.method === 'GET' ? {} : await readBody(req);
      if (req.method === 'POST' && path === '/api/login') return send(200, {}, { 'Set-Cookie': cookie(login(req, body), 12 * 3600) });
      if (req.method === 'POST' && path === '/api/logout') {
        if (token) endSession(db, token);
        return send(200, {}, { 'Set-Cookie': cookie('', 0) });
      }
      const route = routes.find((r) => r.method === req.method && r.re.test(path));
      if (!route) throw new AppError('غير موجود', 404);
      const user = sessionUser(db, token);
      if (!user) throw new AppError('سجّل الدخول أولاً', 401);
      if (route.role !== 'any' && route.role !== user.role) throw new AppError('لا تملك صلاحية هذا الإجراء', 403);
      const result = route.handler({ db, user, body, q: url.searchParams, id: Number(route.re.exec(path)[1]) });
      if (!Buffer.isBuffer(result)) return send(200, result);
      const name = `inventory-${new Date().toISOString().slice(0, 10)}.db`;
      res.writeHead(200, { ...headers, 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"` });
      res.end(result);
    } catch (e) {
      if (!(e instanceof AppError)) console.error(e);
      send(e.status || 500, { error: e instanceof AppError ? e.message : 'حدث خطأ في الخادم' });
    }
  });
}
