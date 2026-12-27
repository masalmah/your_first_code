import { WAREHOUSE } from './db.js';
import { AppError } from './service.js';

const LOW = `s.qty <= CASE WHEN s.location_id=${WAREHOUSE} THEN p.min_warehouse ELSE p.min_shop END
  AND CASE WHEN s.location_id=${WAREHOUSE} THEN p.min_warehouse ELSE p.min_shop END > 0 AND p.active=1`;

/** يقيّد حساب المحل بموقعه مهما طلب؛ والمدير يختار موقعاً أو الكل (0). */
export function scope(user, q) {
  if (user.role !== 'admin') return user.location_id;
  const n = Number(q.get('location') || 0);
  return Number.isInteger(n) && n > 0 ? n : 0;
}
export function range(q) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const from = q.get('from') || '0000-01-01', to = q.get('to') || '9999-12-31';
  if (!re.test(from) || !re.test(to)) throw new AppError('تاريخ غير صالح');
  return [from, to];
}

export function products(db, user) {
  const rows = db.prepare('SELECT * FROM products ORDER BY active DESC, name').all();
  const byProduct = new Map(rows.map((p) => [p.id, {}]));
  for (const s of db.prepare('SELECT * FROM stock').all()) byProduct.get(s.product_id)[s.location_id] = s.qty;
  return rows.map((p) => {
    const st = byProduct.get(p.id);
    if (user.role === 'admin') return { ...p, stock: st, warehouse: st[WAREHOUSE] ?? 0, total: Object.values(st).reduce((a, b) => a + b, 0) };
    const { cost, min_warehouse, ...pub } = p; // التكلفة سرّية عن حسابات المحلات
    return { ...pub, warehouse: st[WAREHOUSE] ?? 0, qty: st[user.location_id] ?? 0 };
  });
}

export function alerts(db, loc, limit = 1000) {
  return db.prepare(`SELECT s.location_id, l.name AS location, p.id AS product_id, p.name, p.sku, p.unit, s.qty,
      CASE WHEN s.location_id=${WAREHOUSE} THEN p.min_warehouse ELSE p.min_shop END AS min
    FROM stock s JOIN products p ON p.id=s.product_id JOIN locations l ON l.id=s.location_id
    WHERE ${LOW} AND (?1=0 OR s.location_id=?1)
    ORDER BY CAST(s.qty AS REAL)/min, p.name LIMIT ?2`).all(loc, limit);
}

export function movements(db, user, q, limit = 300) {
  const [from, to] = range(q);
  const rows = db.prepare(`SELECT m.id, m.ts, m.type, m.qty, m.unit_cost, m.amount, m.ref, m.note, l.name AS location, p.name, p.unit, u.username
    FROM movements m JOIN locations l ON l.id=m.location_id JOIN products p ON p.id=m.product_id JOIN users u ON u.id=m.user_id
    WHERE (?1=0 OR m.location_id=?1) AND (?2='' OR m.type=?2) AND (?3=0 OR m.product_id=?3)
      AND date(m.ts,'localtime') BETWEEN ?4 AND ?5
    ORDER BY m.ts DESC, m.id DESC LIMIT ?6`)
    .all(scope(user, q), q.get('type') || '', Number(q.get('product')) || 0, from, to, limit);
  return user.role === 'admin' ? rows : rows.map(({ unit_cost, ...r }) => r);
}

export function dashboard(db, user, q) {
  const loc = scope(user, q);
  // على مستوى الشركة نعدّ الشراء والبيع فقط؛ التحويل الداخلي ليس وارداً ولا منصرفاً
  const IN = loc ? "('purchase','transfer_in')" : "('purchase')";
  const OUT = loc ? "('sale','return','transfer_out')" : "('sale','return')";
  // نجمع القيمة لا الكمية: لا معنى لجمع كيلوغرامات مع قطع. المحل يراها بسعر البيع لأن التكلفة سرّية
  const base = user.role === 'admin' ? 'unit_cost' : 'unit_price';
  const worth = `ROUND(qty*1.0*${base}/1000)`;
  const months = db.prepare(`WITH RECURSIVE m(d,n) AS (
      SELECT date('now','localtime','start of month','-5 months'),0 UNION ALL SELECT date(d,'+1 month'),n+1 FROM m WHERE n<5),
    agg AS (SELECT strftime('%Y-%m',ts,'localtime') ym,
        SUM(CASE WHEN type IN ${IN} THEN ${worth} ELSE 0 END) i, -SUM(CASE WHEN type IN ${OUT} THEN ${worth} ELSE 0 END) o
      FROM movements WHERE (?1=0 OR location_id=?1) AND ts >= datetime('now','-7 months') GROUP BY ym)
    SELECT strftime('%Y-%m',d) AS month, COALESCE(i,0) AS incoming, COALESCE(o,0) AS outgoing
    FROM m LEFT JOIN agg ON ym=strftime('%Y-%m',d) ORDER BY d`).all(loc);
  const col = user.role === 'admin' ? 'p.cost' : 'p.price';
  const value = db.prepare(`SELECT COALESCE(SUM(ROUND(s.qty*1.0*${col}/1000)),0) v FROM stock s JOIN products p ON p.id=s.product_id WHERE (?1=0 OR s.location_id=?1)`).get(loc).v;
  const transit = db.prepare(`SELECT COALESCE(SUM(ROUND(i.shipped*1.0*${col}/1000)),0) v FROM order_items i JOIN orders o ON o.id=i.order_id
    JOIN products p ON p.id=i.product_id WHERE o.status='shipped' AND (?1=0 OR o.location_id=?1)`).get(loc).v;
  const today = db.prepare(`SELECT COALESCE(SUM(amount),0) v, COUNT(DISTINCT CASE WHEN type='sale' THEN ref END) n
    FROM movements WHERE type IN ('sale','return') AND (?1=0 OR location_id=?1) AND date(ts,'localtime')=date('now','localtime')`).get(loc);
  const health = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(CASE WHEN ${LOW} THEN 1 ELSE 0 END),0) low
    FROM stock s JOIN products p ON p.id=s.product_id WHERE p.active=1 AND (?1=0 OR s.location_id=?1)`).get(loc);
  return {
    months, value, transit, today, health,
    products: db.prepare('SELECT COUNT(*) n FROM products WHERE active=1').get().n,
    categories: db.prepare('SELECT category, COUNT(*) n FROM products WHERE active=1 GROUP BY category ORDER BY n DESC, category').all(),
    alerts: alerts(db, loc, 6),
    recent: movements(db, user, new URLSearchParams({ location: loc }), 6),
  };
}

export function reports(db, user, q) {
  const [from, to] = range(q);
  const loc = scope(user, q);
  const sum = `-COALESCE(SUM(m.qty),0) AS qty, COALESCE(SUM(m.discount),0) AS discount, COALESCE(SUM(m.amount-m.tax),0) AS revenue, COALESCE(SUM(m.tax-m.tax2),0) AS tax1, COALESCE(SUM(m.tax2),0) AS tax2,
    COALESCE(SUM(m.amount-m.tax+ROUND(m.qty*1.0*m.unit_cost/1000)),0) AS profit`;
  const cond = "m.type IN ('sale','return') AND date(m.ts,'localtime') BETWEEN ?1 AND ?2";
  const strip = (rows) => (user.role === 'admin' ? rows : rows.map(({ profit, ...r }) => r));
  return {
    shops: strip(db.prepare(`SELECT l.id, l.name, ${sum}, COUNT(DISTINCT CASE WHEN m.type='sale' THEN m.ref END) AS invoices
      FROM locations l LEFT JOIN movements m ON m.location_id=l.id AND ${cond}
      WHERE l.kind='shop' AND (?3=0 OR l.id=?3) GROUP BY l.id ORDER BY revenue DESC, l.id`).all(from, to, loc)),
    products: strip(db.prepare(`SELECT p.id, p.name, p.sku, p.unit, ${sum} FROM movements m JOIN products p ON p.id=m.product_id
      WHERE ${cond} AND (?3=0 OR m.location_id=?3) GROUP BY p.id ORDER BY revenue DESC`).all(from, to, loc)),
  };
}

export const orders = (db, user, q) => db.prepare(`SELECT o.id, o.status, o.created, o.note, l.name AS location, COUNT(*) AS lines,
    SUM(i.received < i.shipped) AS short
  FROM orders o JOIN locations l ON l.id=o.location_id JOIN order_items i ON i.order_id=o.id
  WHERE (?1=0 OR o.location_id=?1) GROUP BY o.id
  ORDER BY CASE o.status WHEN 'pending' THEN 0 WHEN 'shipped' THEN 1 ELSE 2 END, o.id DESC LIMIT 300`).all(scope(user, q));

/** عدد الطلبات التي تنتظر إجراءً من هذا المستخدم. */
export const waiting = (db, user) => (user.role === 'admin'
  ? db.prepare("SELECT COUNT(*) n FROM orders WHERE status='pending'").get()
  : db.prepare("SELECT COUNT(*) n FROM orders WHERE status='shipped' AND location_id=?").get(user.location_id)).n;

export const sales = (db, user, q) => {
  const [from, to] = range(q);
  return db.prepare(`SELECT s.id, s.ts, s.total, s.discount, s.tax, l.name AS location, COUNT(*) AS lines, SUM(i.refunded) AS refunded
    FROM sales s JOIN locations l ON l.id=s.location_id JOIN sale_items i ON i.sale_id=s.id
    WHERE (?1=0 OR s.location_id=?1) AND date(s.ts,'localtime') BETWEEN ?2 AND ?3
    GROUP BY s.id ORDER BY s.ts DESC, s.id DESC LIMIT 300`).all(scope(user, q), from, to);
};
export const purchases = (db) => db.prepare(`SELECT p.id, p.ts, p.supplier, p.total, u.username FROM purchases p
  JOIN users u ON u.id=p.user_id ORDER BY p.id DESC LIMIT 300`).all();
