import { invoice, lineAmount } from '/calc.js';

// ---------- أدوات ----------
class Raw { constructor(s) { this.s = s; } }
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const out = (v) => (v instanceof Raw ? v.s : Array.isArray(v) ? v.map(out).join('') : v === null || v === undefined || v === false ? '' : esc(v));
/** كل قيمة تُهرَّب تلقائياً ما لم تكن ناتجة عن h نفسها. */
const h = (s, ...v) => new Raw(s.reduce((a, part, i) => a + out(v[i - 1]) + part));
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const root = $('#root'), dialog = $('#dialog'), toastEl = $('#toast'), tip = $('#tip');

const nf = new Intl.NumberFormat('en-US');
const mf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const n = (v) => h`<span class="num">${nf.format(v ?? 0)}</span>`;
const qf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
/** الكميات والمبالغ تصل من الخادم بأجزاء الألف. */
const qty = (v, unit) => h`<span class="num">${qf.format((v ?? 0) / 1000)}</span>${unit && h` <span class="muted">${unit}</span>`}`;
const money = (v) => h`<span class="num">${mf.format((v ?? 0) / 1000)}</span>`;
const cur = () => S.settings.currency;
const pct = (v) => h`<span class="num">${qf.format(v / 1000)}%</span>`;
const taxed = () => S.settings.tax_on === '1';
const maxDiscount = () => (S.settings.discount_on === '1' ? Number(S.settings.max_discount) : 0);
/** أعمدة الضريبة والخصم تظهر عند تفعيلها، أو إن بقيت لها مبالغ من فواتير سابقة. */
const shows = (k, ...lists) => (k.startsWith('tax') ? taxed() : maxDiscount() > 0) || lists.flat().some((r) => r[k]);
const pad = (x) => String(x).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const when = (ts) => { const d = new Date(ts); return h`<span class="num">${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}</span>`; };
const daysAgo = (k) => { const d = new Date(); d.setDate(d.getDate() - k); return ymd(d); };
const digits = (s) => String(s).replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 1632).replace(/٫/g, '.').trim();
const toMilli = (s) => (/^\d+(\.\d{1,3})?$/.test(digits(s)) ? Math.round(Number(digits(s)) * 1000) : NaN);
const toQty = (s, p) => { const v = toMilli(s); return !p.fractional && v % 1000 ? NaN : v; };
const badQty = (p) => new Error(p.fractional ? `أدخل كمية صحيحة لـ «${p.name}»، بثلاث منازل عشرية على الأكثر` : `«${p.name}» يُحسب بالعدد الصحيح (${p.unit})`);
/** يقرأ كميات نموذج أسماء حقوله أرقام الأصناف. */
const readQtys = (f, items) => items.filter((i) => i.product_id in f).map((i) => {
  const v = toQty(f[i.product_id], i); if (Number.isNaN(v)) throw badQty(i);
  return { product_id: i.product_id, qty: v };
});

let toastTimer;
function toast(msg, bad) {
  toastEl.textContent = msg; toastEl.className = bad ? 'bad' : '';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.textContent = ''; }, bad ? 6000 : 3000);
}
async function api(path, method = 'GET', body) {
  let res;
  try {
    res = await fetch(`/api/${path}`, method === 'GET' ? {} : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  } catch { throw new Error('تعذّر الاتصال بالخادم'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== 'login') { login(); throw new Error('انتهت الجلسة، سجّل الدخول من جديد'); }
  if (!res.ok) throw new Error(data.error || 'حدث خطأ');
  return data;
}
/** يعطّل الزر أثناء التنفيذ حتى لا تُسجّل العملية مرتين. */
async function run(btn, fn) {
  if (btn?.disabled) return;
  if (btn) btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message, true); } finally { if (btn) btn.disabled = false; }
}
const onSubmit = (form, fn) => form.addEventListener('submit', (e) => { e.preventDefault(); run($('[type=submit]', form), () => fn(Object.fromEntries(new FormData(form)))); });
function open(content) {
  dialog.innerHTML = out(content);
  $$('[data-close]', dialog).forEach((b) => { b.onclick = () => dialog.close(); });
  if (!dialog.open) dialog.showModal();
}
const empty = (t) => h`<p class="empty">${t}</p>`;
/** heads: عناوين، rows: مصفوفة خلايا */
const table = (heads, rows, none = 'لا توجد بيانات') => (rows.length
  ? h`<div class="scroll"><table><thead><tr>${heads.map((t) => h`<th>${t}</th>`)}</tr></thead><tbody>${rows.map((r) => h`<tr>${r.map((c) => h`<td>${c}</td>`)}</tr>`)}</tbody></table></div>` : empty(none));
function csv(name, heads, rows) {
  // الفاصلة العليا تمنع Excel من تنفيذ نص يبدأ برمز معادلة
  const cell = (v) => `"${(typeof v === 'string' && /^[=+\-@\t]/.test(v) ? `'${v}` : String(v ?? '')).replace(/"/g, '""')}"`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([`\ufeff${[heads, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' }));
  a.download = `${name}-${ymd(new Date())}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const ICON = {
  home: 'M3 11l9-8 9 8M5 9v11h5v-6h4v6h5V9', box: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10', cart: 'M2 3h3l3 12h10l3-9H6M9 20h.01M17 20h.01',
  receipt: 'M5 2v20l3-2 4 2 4-2 3 2V2zM9 7h6M9 12h6', truck: 'M2 5h12v11H2zM14 9h4l4 4v3h-8M6 19h.01M18 19h.01', in: 'M12 3v12M7 10l5 5 5-5M4 20h16', out: 'M12 15V3M7 8l5-5 5 5M4 20h16',
  move: 'M4 8h15l-4-4M20 16H5l4 4', bell: 'M6 16V10a6 6 0 0112 0v6l2 2H4zM10 21h4', chart: 'M4 20V10M10 20V4M16 20v-8M21 20H3', gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3', coins: 'M4 6c0-4 16-4 16 0s-16 4-16 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0',
};
const icon = (k) => h`<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[k]}"/></svg>`;

document.addEventListener('mousemove', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (!t) { tip.style.display = 'none'; return; }
  tip.textContent = t.dataset.tip; tip.style.display = 'block';
  tip.style.left = `${Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8)}px`; tip.style.top = `${Math.max(8, e.clientY - tip.offsetHeight - 10)}px`;
});

// ---------- الحالة والتنقل ----------
let S = null;
const isAdmin = () => S.user.role === 'admin';
const TYPES = { purchase: ['شراء', 'good'], transfer_in: ['وارد من المستودع', 'good'], transfer_out: ['تزويد محل', 'warn'], sale: ['بيع', 'warn'], return: ['مرتجع', 'info'], adjust: ['جرد', 'info'] };
const STATUS = { pending: ['بانتظار الموافقة', 'warn'], shipped: ['في الطريق', 'info'], received: ['تم الاستلام', 'good'], rejected: ['مرفوض', 'bad'], cancelled: ['ملغى', ''] };
const pill = ([t, c]) => h`<span class="pill ${c}">${t}</span>`;
const locSelect = (id, all, kind) => h`<select id="${id}" name="location_id">${all && h`<option value="0">${all}</option>`}${S.locations.filter((l) => !kind || l.kind === kind).map((l) => h`<option value="${l.id}">${l.name}</option>`)}</select>`;

const VIEWS = {
  home: ['الرئيسية', 'home', dashboard], pos: ['بيع جديد', 'cart', pos, 'shop'], products: ['الأصناف والمخزون', 'box', productsView], orders: ['طلبات التزويد', 'truck', ordersView],
  purchases: ['المشتريات', 'in', purchasesView, 'admin'], sales: ['فواتير البيع', 'receipt', salesView], movements: ['حركة المخزون', 'move', movementsView],
  alerts: ['تنبيهات الطلب', 'bell', alertsView], reports: ['التقارير', 'chart', reportsView], settings: ['الإعدادات', 'gear', settingsView],
};
let main, prefill = null, turn = 0;

function login() {
  S = null; if (dialog.open) dialog.close();
  root.innerHTML = out(h`<div class="login"><form><h1>إدارة المخزون</h1>
    <label>اسم المستخدم<input id="u" name="username" autocomplete="username" required autocapitalize="off"></label>
    <label>كلمة المرور<input id="p" name="password" type="password" autocomplete="current-password" required></label>
    <p class="error" role="alert"></p><button class="primary" type="submit">دخول</button></form></div>`);
  const f = $('form', root);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = $('button', f); b.disabled = true;
    try { await api('login', 'POST', Object.fromEntries(new FormData(f))); location.hash = ''; await start(); } catch (err) { $('.error', f).textContent = err.message; b.disabled = false; }
  });
  $('#u').focus();
}
async function render() {
  if (!S) return;
  const mine = ++turn;
  if (dialog.open) dialog.close();
  const key = location.hash.slice(1), allowed = (k) => VIEWS[k] && (!VIEWS[k][3] || VIEWS[k][3] === S.user.role);
  const id = allowed(key) ? key : 'home';
  try {
    S = await api('me');
    if (mine !== turn) return;
    root.innerHTML = out(h`<div class="app"><nav aria-label="القائمة">${Object.entries(VIEWS).filter(([k]) => allowed(k)).map(([k, [t, ic]]) => h`<a href="#${k}" ${k === id && new Raw('aria-current="page"')}>${icon(ic)}${t}${k === 'orders' && S.waiting > 0 && h`<span class="count" title="تنتظر إجراءً منك">${S.waiting}</span>`}</a>`)}
      <div class="who"><span>${isAdmin() ? 'الإدارة' : S.user.location}</span><button id="logout">خروج</button></div></nav>
      <div><header><h1>${id === 'home' ? S.settings.company : VIEWS[id][0]}</h1>${id === 'home' && !isAdmin() && h`<span>${S.user.location}</span>`}<span class="date num">${ymd(new Date())}</span></header><main></main></div></div>`);
    $('#logout').onclick = (e) => run(e.target, async () => { await api('logout', 'POST'); login(); });
    main = $('main', root);
    await VIEWS[id][2](main);
  } catch (e) { toast(e.message, true); }
}
async function start() {
  try { S = await api('me'); } catch (e) { if (!$('.login')) login(); return; }
  render();
}
window.addEventListener('hashchange', render);

// ---------- الرئيسية ----------
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const PALETTE = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac'];
function niceMax(v) { const p = 10 ** Math.floor(Math.log10(Math.max(v, 4))); return [1, 2, 4, 5, 8, 10].find((k) => k * p >= v) * p; }
const cf = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const short = (v) => (v < 10000 ? nf : cf).format(v);
function monthChart(months) {
  const W = 520, H = 240, L = 60, B = 28, T = 22, max = niceMax(Math.max(4, ...months.flatMap((m) => [m.incoming, m.outgoing])));
  const y = (v) => T + (H - B - T) * (1 - Math.max(0, v) / max), slot = (W - L) / months.length, bw = 22;
  const col = (x, v, c) => { const top = y(v), r = Math.min(4, H - B - top); return v > 0 && h`<path fill="${c}" d="M${x} ${H - B}V${top + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${H - B}z"/>`; };
  const last = months.length - 1;
  return h`<div class="legend"><span><i style="background:${PALETTE[0]}"></i>وارد</span><span><i style="background:${PALETTE[1]}"></i>منصرف</span></div>
  <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="قيمة الوارد والمنصرف خلال آخر ستة أشهر">
  ${[0, 0.25, 0.5, 0.75, 1].map((f) => h`<line x1="${L}" x2="${W}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="#dde4ef"/><text x="${L - 8}" y="${y(max * f) + 4}" text-anchor="end">${short(max * f)}</text>`)}
  ${months.map((m, i) => { const cx = L + slot * (i + 0.5), name = MONTHS[Number(m.month.slice(5)) - 1];
    return h`<g data-tip="${name} ${m.month.slice(0, 4)}\nوارد: ${nf.format(m.incoming)}\nمنصرف: ${nf.format(m.outgoing)}"><rect x="${cx - slot / 2}" y="${T}" width="${slot}" height="${H - T}" fill="transparent"/>
    ${col(cx - bw - 1, m.incoming, PALETTE[0])}${col(cx + 1, m.outgoing, PALETTE[1])}<text x="${cx}" y="${H - 8}" text-anchor="middle">${name}</text>
    ${i === last && h`<text class="v" x="${cx - 3}" y="${y(m.incoming) - 5}" text-anchor="end">${short(m.incoming)}</text><text class="v" x="${cx + 3}" y="${y(m.outgoing) - 5}">${short(m.outgoing)}</text>`}</g>`; })}</svg>`;
}
function donut(cats) {
  const list = cats.length > 5 ? [...cats.slice(0, 4), { category: 'أخرى', n: cats.slice(4).reduce((a, c) => a + c.n, 0) }] : cats;
  const total = list.reduce((a, c) => a + c.n, 0), R = 56, C = 2 * Math.PI * R;
  let at = 0;
  if (!total) return empty('أضف أصنافاً لتظهر هنا');
  return h`<div class="donut"><svg class="chart" viewBox="0 0 150 150" role="img" aria-label="توزيع الأصناف حسب التصنيف">${list.map((c, i) => { const len = (c.n / total) * C, seg = h`<circle data-tip="${c.category}: ${c.n}" cx="75" cy="75" r="${R}" fill="none" stroke="${PALETTE[i]}" stroke-width="26" stroke-dasharray="${Math.max(1, len - (list.length > 1 ? 2 : 0))} ${C}" stroke-dashoffset="${-at}" transform="rotate(-90 75 75)"/>`; at += len; return seg; })}
    <text class="v" x="75" y="76" text-anchor="middle" style="font-size:24px">${total}</text><text x="75" y="94" text-anchor="middle">صنف</text></svg>
    <div class="legend col">${list.map((c, i) => h`<span><i style="background:${PALETTE[i]}"></i>${c.category} <b class="num">${Math.round((c.n / total) * 100)}%</b></span>`)}</div></div>`;
}
function gauge({ total, low }) {
  if (!total) return empty('لا يوجد مخزون بعد');
  const ok = (total - low) / total, [label, color] = ok >= 0.9 ? ['جيد', '#0b7a3b'] : ok >= 0.7 ? ['يحتاج متابعة', '#b86e00'] : ['حرج', '#b3261e'];
  const len = Math.PI * 80, p = 'M20 100A80 80 0 01180 100';
  return h`<div class="gauge"><svg class="chart" viewBox="0 0 200 112" role="img" aria-label="${Math.round(ok * 100)}% من الأرصدة فوق الحد الأدنى"><path d="${p}" fill="none" stroke="#e2e8f2" stroke-width="20"/><path d="${p}" fill="none" stroke="${color}" stroke-width="20" stroke-dasharray="${ok * len} ${len}"/>
    <text class="v" x="100" y="98" text-anchor="middle" style="font-size:34px">${Math.floor(ok * 100)}%</text></svg><b style="color:${color}">${label}</b>
    <p class="muted">${low ? h`${n(low)} من ${n(total)} رصيد عند الحد الأدنى أو دونه` : 'كل الأرصدة فوق الحد الأدنى'}</p></div>`;
}
async function dashboard(el) {
  if (isAdmin()) el.innerHTML = out(h`<div class="bar"><label>عرض بيانات${locSelect('loc', 'كل المواقع')}</label></div><div id="d"></div>`);
  else el.innerHTML = '<div id="d"></div>';
  const box = $('#d', el); box.style.cssText = 'display:grid;gap:16px';
  const load = async () => {
    const loc = Number($('#loc', el)?.value || 0);
    const [d, r] = await Promise.all([api(`dashboard?location=${loc}`), isAdmin() && !loc ? api(`reports?from=${daysAgo(29)}&to=${ymd(new Date())}`) : null]);
    for (const x of d.months) { x.incoming = Math.round(x.incoming / 1000); x.outgoing = Math.round(x.outgoing / 1000); }
    const m = d.months.at(-1), basis = isAdmin() ? 'بسعر التكلفة' : 'بسعر البيع', tile = (c, ic, v, t, s) => h`<div class="tile" style="background:${c}">${icon(ic)}<div><b>${v}</b>${t}<small>${s}</small></div></div>`;
    const top = r?.shops[0]?.revenue || 1;
    box.innerHTML = out(h`<div class="tiles">
      ${tile('#1b63b8', 'box', n(d.products), 'الأصناف', 'صنف فعّال')}
      ${tile('#0b7a3b', 'in', n(m.incoming), `وارد الشهر (${cur()})`, basis)}
      ${tile('#a85f00', 'out', n(m.outgoing), `منصرف الشهر (${cur()})`, basis)}
      ${tile('#0b5d4b', 'coins', n(Math.round((d.value + (loc ? 0 : d.transit)) / 1000)), `قيمة المخزون (${cur()})`, isAdmin() ? (loc ? 'بسعر التكلفة' : 'بسعر التكلفة، مع ما في الطريق') : 'بسعر البيع')}
      ${loc !== 1 && tile('#0b2a5b', 'receipt', money(d.today.v), `مبيعات اليوم (${cur()})`, h`${n(d.today.n)} فاتورة`)}</div>
    <div class="grid">
      <section class="card c5 wide"><h2>${icon('chart')}حركة المخزون ${basis} (${cur()})</h2><div class="pad">${monthChart(d.months)}</div></section>
      <section class="card c4"><h2>${icon('box')}توزيع الأصناف</h2><div class="pad">${donut(d.categories)}</div></section>
      <section class="card c3"><h2>${icon('bell')}مستوى المخزون</h2><div class="pad">${gauge(d.health)}</div></section>
      <section class="card c5 wide"><h2 class="alert">${icon('bell')}تنبيهات إعادة الطلب<a href="#alerts">عرض الكل</a></h2>${table(['الصنف', 'الموقع', 'الرصيد', 'الحد'], d.alerts.map((a) => [a.name, a.location, h`<span class="pill bad">${qty(a.qty)}</span>`, qty(a.min, a.unit)]), 'لا توجد تنبيهات حالياً')}</section>
      <section class="card c7 wide"><h2>${icon('move')}آخر الحركات<a href="#movements">عرض الكل</a></h2>${table(['التاريخ', 'النوع', 'الصنف', 'الكمية', 'الموقع'], d.recent.map((x) => [when(x.ts), pill(TYPES[x.type]), x.name, qty(x.qty, x.unit), x.location]), 'لا توجد حركات بعد')}</section>
      ${r && h`<section class="card" style="grid-column:1/-1"><h2>${icon('receipt')}مبيعات المحلات خلال 30 يوماً${taxed() && ' دون الضريبة'} (${cur()})</h2><div class="pad bars">${r.shops.map((s) => h`<span>${s.name}</span><div data-tip="${s.name}\n${s.invoices} فاتورة"><i style="width:${Math.max(0, (s.revenue / top) * 100)}%"></i></div>${money(s.revenue)}`)}</div></section>`}
    </div>`);
  };
  if ($('#loc', el)) $('#loc', el).onchange = () => run(null, load);
  await load();
}

// ---------- محرر الأصناف (للبيع والطلب والشراء) ----------
/** mode: sale | order | purchase. يرجع get() التي تتحقق من الكميات وتعيد البنود. */
function lineEditor(el, products, mode, initial = [], onChange = () => {}) {
  const list = initial.map((i) => ({ ...i }));
  el.innerHTML = out(h`<div class="picker"><label>أضف صنفاً بالاسم أو الرمز أو الباركود<input id="find" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="found"></label><ul id="found" role="listbox" hidden></ul></div><div class="rows"></div>`);
  const find = $('#find', el), ul = $('#found', el), rows = $('.rows', el);
  let hits = [], sel = 0;
  const left = (p) => (mode === 'sale' ? p.qty : p.warehouse);
  const hide = () => { ul.hidden = true; find.setAttribute('aria-expanded', 'false'); };
  function draw() {
    rows.innerHTML = out(list.length ? h`<div class="scroll"><table><thead><tr><th>الصنف</th><th>${mode === 'sale' ? 'المتوفر' : 'في المستودع'}</th><th>الكمية</th>${mode === 'purchase' && h`<th>تكلفة الوحدة</th>`}${mode === 'sale' && h`<th>السعر</th><th>المجموع</th>`}<th></th></tr></thead><tbody>${list.map((l, i) => h`<tr><td class="wrap">${l.p.name} <span class="muted">${l.p.unit}</span></td><td>${qty(left(l.p))}</td>
      <td><input data-q="${i}" inputmode="decimal" value="${l.qty}" aria-label="كمية ${l.p.name} (${l.p.unit})"></td>${mode === 'purchase' && h`<td><input data-c="${i}" inputmode="decimal" value="${l.cost}" aria-label="تكلفة ${l.p.name}"></td>`}
      ${mode === 'sale' && h`<td>${money(l.p.price)}</td><td data-t="${i}">${money(lineAmount(toQty(l.qty, l.p) || 0, l.p.price))}</td>`}<td><button type="button" class="small danger" data-x="${i}">حذف</button></td></tr>`)}</tbody></table></div>` : empty('لم تُضف أصنافاً بعد'));
    onChange(list);
  }
  function add(p) {
    const l = list.find((x) => x.p.id === p.id);
    if (l) l.qty = String(((toQty(l.qty, p) || 0) + 1000) / 1000); else list.push({ p, qty: '1', cost: String((p.cost ?? 0) / 1000) });
    find.value = ''; hide(); draw();
    // ما يوزن أو يُقاس يحتاج إدخال كميته فوراً
    const q = p.fractional && $(`[data-q="${list.findIndex((x) => x.p.id === p.id)}"]`, rows);
    if (q) { q.focus(); q.select(); } else find.focus();
  }
  function search() {
    const t = digits(find.value).toLowerCase();
    hits = t ? products.filter((p) => p.active && (p.name.toLowerCase().includes(t) || p.sku.toLowerCase().includes(t))).slice(0, 12) : [];
    sel = 0; show();
  }
  function show() {
    ul.hidden = !find.value.trim(); find.setAttribute('aria-expanded', String(!ul.hidden));
    ul.innerHTML = out(hits.length ? hits.map((p, i) => h`<li role="option" data-i="${i}" aria-selected="${i === sel}"><span>${p.name} <span class="muted num">${p.sku}</span></span><span class="muted">${qty(left(p), p.unit)}</span></li>`) : h`<li class="muted">لا يوجد صنف مطابق</li>`);
  }
  find.oninput = search;
  find.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); const exact = products.find((p) => p.active && p.sku.toLowerCase() === digits(find.value).toLowerCase()); if (exact || hits[sel]) add(exact || hits[sel]); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (hits.length) { sel = (sel + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; show(); } }
    if (e.key === 'Escape' && !ul.hidden) { e.preventDefault(); hide(); }
  };
  find.onblur = () => setTimeout(hide, 150);
  ul.onmousedown = (e) => { e.preventDefault(); const li = e.target.closest('[data-i]'); if (li) add(hits[li.dataset.i]); };
  rows.oninput = ({ target: t }) => {
    if (t.dataset.q) { const l = list[t.dataset.q]; l.qty = t.value; const c = $(`[data-t="${t.dataset.q}"]`, rows); if (c) c.innerHTML = out(money(lineAmount(toQty(l.qty, l.p) || 0, l.p.price))); }
    if (t.dataset.c) list[t.dataset.c].cost = t.value;
    onChange(list);
  };
  rows.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); find.focus(); } };
  rows.onclick = (e) => { const x = e.target.dataset.x; if (x) { list.splice(x, 1); draw(); } };
  draw();
  return () => {
    if (!list.length) throw new Error('أضف صنفاً واحداً على الأقل');
    return list.map((l) => {
      const v = toQty(l.qty, l.p), item = { product_id: l.p.id, qty: v };
      if (!(v > 0)) throw badQty(l.p);
      if (mode === 'purchase') { item.cost = toMilli(l.cost); if (Number.isNaN(item.cost)) throw new Error(`أدخل تكلفة صحيحة لـ «${l.p.name}»`); }
      return item;
    });
  };
}

// ---------- البيع ----------
/** المجموع والخصم والضريبة قبل الإجمالي؛ لا يظهر إن لم يكن هناك خصم ولا ضريبة. */
const breakdown = (s) => (s.discount > 0 || s.tax > 0) && h`<dl class="sums"><dt>المجموع</dt><dd>${money(s.gross)}</dd>
  ${s.discount > 0 && h`<dt>الخصم</dt><dd>${money(-s.discount)}</dd>`}${[[S.settings.tax_name, s.tax - s.tax2], [S.settings.tax_name2, s.tax2]].map(([name, v]) => v > 0 && h`<dt>${name}${s.inclusive ? ' (مشمولة)' : ''}</dt><dd>${money(v)}</dd>`)}</dl>`;
async function pos(el) {
  const products = await api('products'), max = maxDiscount(), inclusive = S.settings.tax_inclusive === '1';
  el.innerHTML = out(h`<section class="card" style="overflow:visible"><div class="pad"><div id="lines"></div>
    <div class="bar" style="margin-top:14px" ${!max && new Raw('hidden')}><label>خصم على الفاتورة (حتى ${pct(max)})<input id="dv" inputmode="decimal" placeholder="0"></label><label>نوع الخصم<select id="dt"><option value="percent">نسبة %</option><option value="amount">مبلغ (${cur()})</option></select></label></div>
    <div id="parts"></div><div class="actions" style="align-items:center"><span class="total" id="sum" style="margin-inline-end:auto"></span><button class="primary" id="pay">تسجيل البيع</button></div></div></section>`);
  let inv, list = [];
  const discount = () => { const v = $('#dv', el).value.trim(); return v ? { type: $('#dt', el).value, value: toMilli(v) } : null; };
  const calc = () => {
    const d = discount();
    inv = invoice(list.map((x) => ({ qty: toQty(x.qty, x.p) || 0, price: x.p.price, rate: taxed() ? x.p.tax_rate ?? Number(S.settings.tax_rate) : 0, rate2: taxed() ? x.p.tax_rate2 ?? Number(S.settings.tax_rate2) : 0 })), d && (d.value || 0) >= 0 && !Number.isNaN(d.value) ? d : null, inclusive);
    $('#parts', el).innerHTML = out(breakdown({ ...inv, inclusive }));
    $('#sum', el).innerHTML = out(h`${money(inv.total)} ${cur()}`);
  };
  const get = lineEditor($('#lines', el), products, 'sale', [], (l) => { list = l; calc(); });
  $('#dv', el).oninput = calc; $('#dt', el).onchange = calc;
  $('#pay', el).onclick = (e) => run(e.target, async () => {
    const items = get(), d = discount();
    if (d && Number.isNaN(d.value)) throw new Error('أدخل خصماً صحيحاً');
    const { id } = await api('sales', 'POST', { items, discount: d, total: inv.total }); toast(`سُجّلت الفاتورة رقم ${id}`); await pos(el); await saleDialog(id); });
  $('#find', el).focus();
}
async function saleDialog(id) {
  const s = await api(`sales/${id}`), back = s.items.reduce((a, i) => a + i.refunded, 0), can = s.items.some((i) => i.returned < i.qty);
  open(h`<h2>${S.settings.company}</h2><p>${s.location} <span class="num">${s.phone}</span></p><p class="muted">فاتورة رقم ${n(s.id)} بتاريخ ${when(s.ts)}</p>${S.settings.tax_id && h`<p class="muted">الرقم الضريبي <span class="num">${S.settings.tax_id}</span></p>`}
    <div class="scroll"><table><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>المجموع</th>${back > 0 && h`<th>مرتجع</th>`}</tr></thead><tbody>${s.items.map((i) => h`<tr><td class="wrap">${i.name}</td><td>${qty(i.qty, i.unit)}</td><td>${money(i.price)}</td><td>${money(i.gross)}</td>${back > 0 && h`<td>${qty(i.returned)}</td>`}</tr>`)}</tbody></table></div>
    ${breakdown(s)}<p class="total">${money(s.total)} ${cur()}</p>${back > 0 && h`<p>قيمة المرتجع: ${money(back)} ${cur()}</p>`}
    <div class="actions noprint">${can && h`<button class="danger" id="ret">إرجاع أصناف</button>`}<button id="print">طباعة</button><button class="primary" data-close>إغلاق</button></div>`);
  $('#print').onclick = () => print();
  if (can) $('#ret').onclick = () => {
    open(h`<h2>إرجاع من الفاتورة ${n(id)}</h2><p class="muted">تعود الكمية إلى مخزون ${s.location}، ويُحسب المبلغ المسترد بعد الخصم ومع الضريبة.</p><form>${table(['الصنف', 'يمكن إرجاعه', 'كمية المرتجع'], s.items.filter((i) => i.returned < i.qty).map((i) => [i.name, qty(i.qty - i.returned, i.unit), h`<input name="${i.product_id}" inputmode="decimal" value="0" aria-label="مرتجع ${i.name}">`]))}
      <div class="actions"><button type="button" data-close>إلغاء</button><button class="primary" type="submit">تأكيد الإرجاع</button></div></form>`);
    onSubmit($('form', dialog), async (f) => {
      const items = readQtys(f, s.items);
      await api(`sales/${id}/return`, 'POST', { items: items.filter((i) => i.qty) });
      toast('سُجّل المرتجع'); await render(); await saleDialog(id);
    });
  };
}
const rangeFields = (days) => h`<label>من<input id="from" type="date" value="${daysAgo(days)}"></label><label>إلى<input id="to" type="date" value="${ymd(new Date())}"></label>`;
const params = (el) => new URLSearchParams({ location: $('#loc', el)?.value || 0, from: $('#from', el)?.value || '', to: $('#to', el)?.value || '', type: $('#type', el)?.value || '' });
function filters(el, load) { $$('.bar select,.bar input', el).forEach((c) => { c.onchange = () => run(null, load); }); return load(); }

async function salesView(el) {
  el.innerHTML = out(h`<div class="bar">${isAdmin() && h`<label>المحل${locSelect('loc', 'كل المحلات', 'shop')}</label>`}${rangeFields(30)}</div><section class="card" id="t"></section>`);
  await filters(el, async () => {
    const rows = await api(`sales?${params(el)}`);
    const D = shows('discount', rows), X = shows('tax', rows), only = (r) => r.filter((c) => c !== false);
    $('#t', el).innerHTML = out(h`${table(only(['رقم', 'التاريخ', 'المحل', 'الأصناف', `المدفوع (${cur()})`, D && 'الخصم', X && 'الضريبة', 'المرتجع', '']), rows.map((s) => only([n(s.id), when(s.ts), s.location, n(s.lines), money(s.total), D && (s.discount ? money(s.discount) : ''), X && (s.tax ? money(s.tax) : ''), s.refunded ? money(s.refunded) : '', h`<button class="small" data-id="${s.id}">عرض</button>`])), 'لا توجد فواتير في هذه الفترة')}${rows.length === 300 && h`<p class="pad muted">تظهر أحدث 300 فاتورة. ضيّق الفترة لرؤية الأقدم.</p>`}`);
  });
  $('#t', el).onclick = (e) => { if (e.target.dataset.id) run(e.target, () => saleDialog(e.target.dataset.id)); };
}

// ---------- الأصناف ----------
async function productsView(el) {
  const list = await api('products');
  el.innerHTML = out(h`<div class="bar"><label class="grow">بحث<input id="s" type="search" placeholder="الاسم أو الرمز أو التصنيف"></label><button id="csv">تصدير إلى Excel</button>${isAdmin() && h`<button class="primary" id="new">إضافة صنف</button>`}</div><section class="card" id="t"></section>`);
  const draw = () => {
    const t = digits($('#s', el).value).toLowerCase(), rows = list.filter((p) => `${p.name} ${p.sku} ${p.category}`.toLowerCase().includes(t));
    $('#t', el).innerHTML = out(!rows.length ? empty(list.length ? 'لا يوجد صنف مطابق' : 'لا توجد أصناف بعد') : h`<div class="scroll"><table><thead><tr><th>الرمز</th><th>الصنف</th><th>التصنيف</th>${isAdmin() && h`<th>التكلفة</th>`}<th>السعر</th><th>المستودع</th><th>${isAdmin() ? 'كل المواقع' : 'رصيد المحل'}</th>${isAdmin() && h`<th></th>`}</tr></thead><tbody>${rows.map((p) => h`<tr class="${!p.active && 'off'}"><td class="num">${p.sku}</td><td class="wrap">${p.name} <span class="muted">${p.unit}</span> ${!p.active && pill(['موقوف', ''])}</td><td>${p.category}</td>${isAdmin() && h`<td>${money(p.cost)}</td>`}<td>${money(p.price)}</td>
      <td>${qty(p.warehouse)}</td><td>${qty(isAdmin() ? p.total : p.qty)}</td>${isAdmin() && h`<td><button class="small" data-stock="${p.id}">الأرصدة والجرد</button> <button class="small" data-edit="${p.id}">تعديل</button></td>`}</tr>`)}</tbody></table></div>`);
  };
  $('#s', el).oninput = draw; draw();
  $('#csv', el).onclick = () => (isAdmin()
    ? csv('stock', ['الرمز', 'الصنف', 'التصنيف', 'الوحدة', 'التكلفة', 'السعر', ...S.locations.map((l) => l.name)], list.map((p) => [p.sku, p.name, p.category, p.unit, p.cost / 1000, p.price / 1000, ...S.locations.map((l) => (p.stock[l.id] ?? 0) / 1000)]))
    : csv('stock', ['الرمز', 'الصنف', 'التصنيف', 'الوحدة', 'السعر', 'رصيد المحل'], list.map((p) => [p.sku, p.name, p.category, p.unit, p.price / 1000, p.qty / 1000])));
  if (!isAdmin()) return;
  $('#new', el).onclick = () => productForm(list);
  $('#t', el).onclick = ({ target: { dataset: d } }) => { const p = list.find((x) => x.id === Number(d.edit || d.stock)); if (d.edit) productForm(list, p); if (d.stock) stockDialog(p); };
}
const UNITS = {
  'بالعدد': ['قطعة', 'علبة', 'عبوة', 'كرتونة', 'كيس', 'طقم', 'زوج', 'دزينة', 'ربطة'], 'بالوزن': ['كيلوغرام', 'غرام', 'طن', 'رطل', 'أونصة'],
  'بالحجم': ['لتر', 'مليلتر', 'غالون', 'متر مكعب'], 'بالطول': ['متر', 'سنتيمتر'], 'بالمساحة': ['متر مربع'],
};
const measureOf = (unit) => Object.keys(UNITS).find((k) => UNITS[k].includes(unit));
function productForm(list, p) {
  // صنف وحدته غير قياسية، أو مضبوط بخلاف المعتاد لوحدته، يُعرض كوحدة مخصّصة
  const unit = p?.unit ?? 'قطعة', m = measureOf(unit), custom = !m || (p && Boolean(p.fractional) !== (m !== 'بالعدد'));
  const f = (name, label, value, extra = '') => h`<label>${label}<input name="${name}" value="${value}" required ${new Raw(extra)}></label>`;
  const pair = `${p?.tax_rate ?? 'g'}/${p?.tax_rate2 ?? 'g'}`, taxKind = { 'g/g': 'general', '0/g': 'only2', 'g/0': 'only1', '0/0': 'exempt' }[pair] ?? 'own';
  open(h`<h2>${p ? 'تعديل صنف' : 'صنف جديد'}</h2><form><div class="fields">${f('name', 'اسم الصنف', p?.name)}${f('sku', 'الرمز / الباركود', p?.sku)}${f('category', 'التصنيف', p?.category, 'list="cats"')}<label>وحدة القياس<select id="unit" name="unit">${Object.entries(UNITS).map(([g, us]) => h`<optgroup label="${g}">${us.map((u) => h`<option ${!custom && u === unit && new Raw('selected')}>${u}</option>`)}</optgroup>`)}<option value="" ${custom && new Raw('selected')}>وحدة أخرى</option></select></label>
    <label class="cu">اسم الوحدة<input name="unit2" value="${custom && unit}" maxlength="30"></label><label class="cu">تقبل الكسور؟<select name="frac2"><option value="1">نعم، مثل 1.5</option><option value="0" ${custom && p && !p.fractional && new Raw('selected')}>لا، عدد صحيح فقط</option></select></label>
    ${!p && f('cost', `تكلفة الوحدة (${cur()})`, '0', 'inputmode="decimal"')}${f('price', `سعر بيع الوحدة (${cur()})`, p ? p.price / 1000 : '', 'inputmode="decimal"')}${f('min_warehouse', 'الحد الأدنى في المستودع', (p?.min_warehouse ?? 0) / 1000, 'inputmode="decimal"')}${f('min_shop', 'الحد الأدنى في كل محل', (p?.min_shop ?? 0) / 1000, 'inputmode="decimal"')}
    <label ${!taxed() && new Raw('hidden')}>الضريبة<select id="tx" name="tax">${Object.entries({ general: `النسب العامة (${qf.format((Number(S.settings.tax_rate) + Number(S.settings.tax_rate2)) / 1000)}%)`, only2: `${S.settings.tax_name2} فقط`, only1: `${S.settings.tax_name} فقط`, exempt: 'معفى من الضريبتين', own: 'نسب خاصة' }).map(([k, t]) => h`<option value="${k}" ${k === taxKind && new Raw('selected')}>${t}</option>`)}</select></label>
    <label class="txv">${S.settings.tax_name} %<input name="own1" inputmode="decimal" value="${(p?.tax_rate ?? 0) / 1000}"></label><label class="txv">${S.settings.tax_name2} %<input name="own2" inputmode="decimal" value="${(p?.tax_rate2 ?? 0) / 1000}"></label>
    ${p && h`<label>الحالة<select name="active"><option value="1">فعّال</option><option value="0" ${!p.active && new Raw('selected')}>موقوف</option></select></label>`}</div><datalist id="cats">${[...new Set(list.map((x) => x.category))].map((c) => h`<option value="${c}">`)}</datalist>
    <p class="muted">${p ? 'التكلفة تُحسب تلقائياً من المشتريات. ' : 'يبدأ الرصيد من صفر؛ أدخل الكميات من شاشة المشتريات. '}الحد الأدنى صفر يعني بلا تنبيه.</p>
    <div class="actions"><button type="button" data-close>إلغاء</button><button class="primary" type="submit">حفظ</button></div></form>`);
  const swap = () => { const on = !$('#unit').value; $$('.cu', dialog).forEach((x) => { x.hidden = !on; }); $('.cu input', dialog).required = on; const own = taxed() && $('#tx').value === 'own'; $$('.txv', dialog).forEach((x) => { x.hidden = !own; }); };
  $('#unit').onchange = swap; $('#tx').onchange = swap; swap();
  onSubmit($('form', dialog), async (d) => {
    const fractional = d.unit ? measureOf(d.unit) !== 'بالعدد' : d.frac2 === '1';
    const b = { name: d.name, category: d.category, sku: digits(d.sku), unit: d.unit || d.unit2, fractional, price: toMilli(d.price), min_warehouse: toQty(d.min_warehouse, { fractional }), min_shop: toQty(d.min_shop, { fractional }), tax_rate: { general: null, only1: null, only2: 0, exempt: 0, own: toMilli(d.own1) }[d.tax], tax_rate2: { general: null, only1: 0, only2: null, exempt: 0, own: toMilli(d.own2) }[d.tax], active: d.active !== '0' };
    if (!p) b.cost = toMilli(d.cost);
    if ([b.price, b.min_warehouse, b.min_shop, b.tax_rate ?? 0, b.tax_rate2 ?? 0, b.cost ?? 0].some(Number.isNaN)) throw new Error('تحقق من الأرقام المدخلة');
    await api(p ? `products/${p.id}` : 'products', p ? 'PUT' : 'POST', b); toast('تم الحفظ'); await render();
  });
}
function stockDialog(p) {
  open(h`<h2>أرصدة ${p.name}</h2>${table(['الموقع', 'الرصيد المسجّل'], S.locations.map((l) => [l.name, qty(p.stock[l.id], p.unit)]))}
    <h2 style="margin-top:20px">تسجيل جرد</h2><form><div class="fields"><label>الموقع${locSelect('al')}</label><label>الكمية الفعلية (${p.unit})<input name="counted" inputmode="decimal" required></label><label>السبب<input name="note" required placeholder="جرد دوري، تلف، فقدان"></label></div>
    <div class="actions"><button type="button" data-close>إغلاق</button><button class="primary" type="submit">تصحيح الرصيد</button></div></form>`);
  onSubmit($('form', dialog), async (f) => {
    const counted = toQty(f.counted, p); if (Number.isNaN(counted)) throw badQty(p);
    const { diff } = await api('adjust', 'POST', { product_id: p.id, location_id: Number(f.location_id), counted, note: f.note });
    toast(diff ? `صُحّح الرصيد، الفرق ${diff / 1000} ${p.unit}` : 'الرصيد مطابق، لا فرق'); await render();
  });
}

// ---------- الطلبات ----------
async function ordersView(el) {
  const rows = await api('orders');
  el.innerHTML = out(h`<div class="bar"><button class="primary" id="new">${isAdmin() ? 'تزويد محل' : 'طلب بضاعة'}</button></div><section class="card">${table(['رقم', 'التاريخ', 'المحل', 'الحالة', 'الأصناف', 'ملاحظة', ''], rows.map((o) => [n(o.id), when(o.created), o.location, pill(STATUS[o.status]), n(o.lines), o.short > 0 ? pill([`عجز في ${o.short} من الأصناف`, 'bad']) : o.note, h`<button class="small" data-id="${o.id}">${(isAdmin() ? o.status === 'pending' : o.status === 'shipped') ? 'مراجعة' : 'عرض'}</button>`]), 'لا توجد طلبات بعد')}</section>`);
  $('#new', el).onclick = (e) => run(e.target, () => newOrder());
  $('.card', el).onclick = (e) => { if (e.target.dataset.id) run(e.target, () => orderDialog(e.target.dataset.id)); };
  if (prefill) { const p = prefill; prefill = null; await newOrder(p); }
}
async function newOrder({ location_id, items = [] } = {}) {
  const products = await api('products');
  open(h`<h2>${isAdmin() ? 'تزويد محل' : 'طلب بضاعة من المستودع'}</h2><form><div class="fields">${isAdmin() && h`<label>المحل${locSelect('ol', null, 'shop')}</label>`}<label>ملاحظة (اختياري)<input name="note" maxlength="300"></label></div><div id="lines" style="margin-top:12px"></div>
    <div class="actions"><button type="button" data-close>إلغاء</button><button class="primary" type="submit">${isAdmin() ? 'متابعة إلى الإرسال' : 'إرسال الطلب'}</button></div></form>`);
  if (location_id && isAdmin()) $('#ol').value = location_id;
  const get = lineEditor($('#lines', dialog), products, 'order', items.map((i) => ({ p: products.find((p) => p.id === i.product_id), qty: String(i.qty / 1000) })));
  onSubmit($('form', dialog), async (f) => {
    const { id } = await api('orders', 'POST', { items: get(), note: f.note, location_id: Number(f.location_id) });
    await render(); if (isAdmin()) await orderDialog(id); else toast(`أُرسل الطلب رقم ${id} إلى المستودع`);
  });
}
async function orderDialog(id) {
  const o = await api(`orders/${id}`), ship = isAdmin() && o.status === 'pending', recv = !isAdmin() && o.status === 'shipped', edit = ship || recv;
  open(h`<h2>طلب ${n(o.id)} إلى ${o.location} ${pill(STATUS[o.status])}</h2>${o.note && h`<p>${o.note}</p>`}
    <p class="muted">أُنشئ ${when(o.created)}${o.shipped && h`، أُرسل ${when(o.shipped)}`}${o.received && h`، استُلم ${when(o.received)}`}</p>
    ${edit && h`<p>${ship ? 'راجع الكميات ثم أرسل. تُخصم من المستودع فور الإرسال.' : 'أدخل ما وصل فعلاً. أي فرق عن المُرسل يظهر للإدارة كعجز.'}</p>`}
    <form>${table(['الصنف', ship && 'في المستودع', 'المطلوب', !ship && 'المُرسل', recv ? 'وصل فعلاً' : ship ? 'سيُرسل' : 'المُستلم'].filter(Boolean), o.items.map((i) => [i.name, ship && qty(i.available), qty(i.requested, i.unit), !ship && (i.shipped == null ? '' : qty(i.shipped)),
      edit ? h`<input name="${i.product_id}" inputmode="decimal" value="${(ship ? Math.min(i.requested, i.available) : i.shipped) / 1000}" aria-label="كمية ${i.name}">` : i.received == null ? '' : qty(i.received)].filter((x) => x !== false)))}
    <div class="actions">${o.status === 'pending' && h`<button type="button" class="danger" id="no">${isAdmin() ? 'رفض الطلب' : 'إلغاء الطلب'}</button>`}<button type="button" data-close>إغلاق</button>${edit && h`<button class="primary" type="submit">${ship ? 'إرسال إلى المحل' : 'تأكيد الاستلام'}</button>`}</div></form>`);
  if ($('#no')) $('#no').onclick = (e) => run(e.target, async () => { await api(`orders/${id}/close`, 'POST'); toast(isAdmin() ? 'رُفض الطلب' : 'أُلغي الطلب'); await render(); });
  if (edit) onSubmit($('form', dialog), async (f) => {
    const items = readQtys(f, o.items);
    await api(`orders/${id}/${ship ? 'ship' : 'receive'}`, 'POST', { items }); toast(ship ? 'أُرسلت البضاعة' : 'أُضيفت البضاعة إلى مخزون المحل'); await render();
  });
}

// ---------- المشتريات ----------
async function purchasesView(el) {
  const rows = await api('purchases');
  el.innerHTML = out(h`<div class="bar"><button class="primary" id="new">تسجيل شراء</button></div><section class="card">${table(['رقم', 'التاريخ', 'المورّد', `الإجمالي (${cur()})`], rows.map((p) => [n(p.id), when(p.ts), p.supplier, money(p.total)]), 'لا توجد مشتريات بعد')}</section>`);
  $('#new', el).onclick = (e) => run(e.target, () => newPurchase());
  if (prefill) { const p = prefill; prefill = null; await newPurchase(p); }
}
async function newPurchase({ items = [] } = {}) {
  const products = await api('products');
  open(h`<h2>تسجيل شراء إلى المستودع</h2><form><label>المورّد<input name="supplier" required maxlength="120"></label><div id="lines" style="margin-top:12px"></div><p class="total" id="sum"></p><div class="actions"><button type="button" data-close>إلغاء</button><button class="primary" type="submit">حفظ وإضافة إلى المستودع</button></div></form>`);
  const get = lineEditor($('#lines', dialog), products, 'purchase', items.map((i) => { const p = products.find((x) => x.id === i.product_id); return { p, qty: String(i.qty / 1000), cost: String(p.cost / 1000) }; }),
    (l) => { $('#sum', dialog).innerHTML = out(h`${money(l.reduce((a, x) => a + lineAmount(toQty(x.qty, x.p) || 0, toMilli(x.cost) || 0), 0))} ${cur()}`); });
  onSubmit($('form', dialog), async (f) => { await api('purchases', 'POST', { supplier: f.supplier, items: get() }); toast('أُضيفت البضاعة إلى المستودع'); await render(); });
}

// ---------- الحركات والتنبيهات والتقارير ----------
async function movementsView(el) {
  el.innerHTML = out(h`<div class="bar">${isAdmin() && h`<label>الموقع${locSelect('loc', 'كل المواقع')}</label>`}<label>النوع<select id="type"><option value="">كل الأنواع</option>${Object.entries(TYPES).filter(([k]) => isAdmin() || !['purchase', 'transfer_out'].includes(k)).map(([k, [t]]) => h`<option value="${k}">${t}</option>`)}</select></label>${rangeFields(30)}</div><section class="card" id="t"></section>`);
  await filters(el, async () => {
    const rows = await api(`movements?${params(el)}`);
    $('#t', el).innerHTML = out(h`${table(['التاريخ', 'النوع', 'الصنف', 'الكمية', 'الموقع', 'المرجع', 'ملاحظة', 'المستخدم'], rows.map((m) => [when(m.ts), pill(TYPES[m.type]), m.name, qty(m.qty, m.unit), m.location, h`<span class="num">${m.ref}</span>`, m.note, m.username]), 'لا توجد حركات في هذه الفترة')}${rows.length === 300 && h`<p class="pad muted">تظهر أحدث 300 حركة. ضيّق الفترة لرؤية الأقدم.</p>`}`);
  });
}
async function alertsView(el) {
  el.innerHTML = out(h`${isAdmin() && h`<div class="bar"><label>الموقع${locSelect('loc', 'كل المواقع')}</label></div>`}<section class="card" id="t"></section>`);
  let rows = [];
  await filters(el, async () => {
    rows = await api(`alerts?${params(el)}`);
    const groups = [...new Set(rows.map((r) => r.location_id))].sort((a, b) => a - b);
    $('#t', el).innerHTML = out(rows.length ? groups.map((g) => { const r = rows.filter((x) => x.location_id === g);
      return h`<div class="pad bar" style="align-items:center"><h3>${r[0].location} <span class="muted">(${n(r.length)})</span></h3><button class="small primary end" data-g="${g}">${g === 1 ? 'تجهيز شراء' : isAdmin() ? 'تجهيز تزويد' : 'طلب الكل'}</button></div>
      ${table(['الصنف', 'الرصيد', 'الحد الأدنى', 'الحالة'], r.map((a) => [a.name, qty(a.qty, a.unit), qty(a.min), pill(a.qty ? ['يحتاج طلب', 'warn'] : ['نفد', 'bad'])]))}`; }) : empty('كل الأرصدة فوق الحد الأدنى'));
  });
  $('#t', el).onclick = (e) => {
    const g = Number(e.target.dataset.g); if (!g) return;
    // نقترح كمية تعيد الرصيد إلى ضعف الحد الأدنى
    prefill = { location_id: g, items: rows.filter((r) => r.location_id === g).map((r) => ({ product_id: r.product_id, qty: r.min * 2 - r.qty })) };
    location.hash = g === 1 ? 'purchases' : 'orders';
  };
}
async function reportsView(el) {
  el.innerHTML = out(h`<div class="bar">${isAdmin() && h`<label>المحل${locSelect('loc', 'كل المحلات', 'shop')}</label>`}${rangeFields(29)}<button id="csv" class="end">تصدير إلى Excel</button></div><section class="card" id="a"></section><section class="card" id="b"></section>`);
  let cols = [];
  const pick = () => [...(shows('discount', r.shops) ? [['discount', 'الخصومات', money]] : []), ['revenue', shows('tax1', r.shops) || shows('tax2', r.shops) ? 'صافي المبيعات دون الضريبة' : 'صافي المبيعات', money], ...[['tax1', S.settings.tax_name, money], ['tax2', S.settings.tax_name2, money]].filter(([k]) => shows(k, r.shops)), ...(isAdmin() ? [['profit', 'الربح الإجمالي', (v) => money(Math.round(v / 10) * 10)]] : [])];
  let r;
  await filters(el, async () => {
    r = await api(`reports?${params(el)}`);
    cols = pick();
    const sum = (rows, k) => rows.reduce((a, x) => a + x[k], 0);
    const block = (title, head, first, get, rows) => h`<h2>${title} (${cur()})</h2>${rows.length ? h`<div class="scroll"><table><thead><tr><th>${head}</th><th>${first}</th>${cols.map((c) => h`<th>${c[1]}</th>`)}</tr></thead><tbody>${rows.map((x) => h`<tr><td>${x.name}</td><td>${get(x)}</td>${cols.map(([k, , f]) => h`<td>${f(x[k])}</td>`)}</tr>`)}</tbody>${rows.length > 1 && h`<tfoot><tr><td colspan="2">الإجمالي</td>${cols.map(([k, , f]) => h`<td>${f(sum(rows, k))}</td>`)}</tr></tfoot>`}</table></div>` : empty('لا توجد مبيعات في هذه الفترة')}`;
    $('#a', el).innerHTML = out(block('المبيعات حسب المحل', 'المحل', 'الفواتير', (x) => n(x.invoices), r.shops)); $('#b', el).innerHTML = out(block('المبيعات حسب الصنف', 'الصنف', 'الكمية', (x) => qty(x.qty, x.unit), r.products));
  });
  $('#csv', el).onclick = () => { const row = (t) => (x) => [t, x.name, x.invoices ?? '', x.unit ? x.qty / 1000 : '', x.unit ?? '', ...cols.map(([k]) => x[k] / 1000)]; csv('report', ['القسم', 'الاسم', 'الفواتير', 'الكمية', 'الوحدة', ...cols.map((c) => c[1])], [...r.shops.map(row('محل')), ...r.products.map(row('صنف'))]); };
}

// ---------- الإعدادات ----------
const CURRENCIES = ['دينار أردني', 'شيكل', 'دولار أمريكي', 'يورو', 'ريال سعودي', 'درهم إماراتي', 'دينار كويتي', 'ريال قطري', 'دينار بحريني', 'ريال عماني', 'جنيه مصري', 'دينار عراقي', 'ليرة سورية', 'ليرة لبنانية', 'ريال يمني', 'دينار ليبي', 'دينار تونسي', 'دينار جزائري', 'درهم مغربي', 'جنيه سوداني', 'ليرة تركية'];
async function settingsView(el) {
  const shops = isAdmin() ? await api('shops') : [];
  el.innerHTML = out(h`${isAdmin() && h`<section class="card"><h2>بيانات الشركة</h2><form id="co" class="pad"><div class="fields"><label>اسم الشركة<input name="company" value="${S.settings.company}" required></label><label>العملة<select id="cur" name="currency">${CURRENCIES.map((c) => h`<option ${c === cur() && new Raw('selected')}>${c}</option>`)}<option value="" ${!CURRENCIES.includes(cur()) && new Raw('selected')}>عملة أخرى</option></select></label>
      <label id="other">اسم العملة<input name="other" value="${!CURRENCIES.includes(cur()) && cur()}" maxlength="30"></label>
      </div><h3 style="margin-top:16px"><label class="check"><input type="checkbox" id="tax_on" name="tax_on" ${taxed() && new Raw('checked')}>تطبيق الضريبة على الفواتير</label></h3><div class="fields" data-if="tax_on">
      ${[['', 'الأولى'], ['2', 'الثانية']].map(([k, t]) => h`<label>الضريبة ${t}<input name="tax_name${k}" value="${S.settings[`tax_name${k}`]}" maxlength="40" required></label><label>نسبتها %<input name="tax_rate${k}" inputmode="decimal" value="${S.settings[`tax_rate${k}`] / 1000}" required></label>`)}
      <label>المجموع<output id="taxsum" class="total"></output></label><label>أسعار البيع<select name="tax_inclusive"><option value="1">شاملة الضريبة</option><option value="0" ${S.settings.tax_inclusive === '0' && new Raw('selected')}>تُضاف الضريبة عليها</option></select></label>
      <label>الرقم الضريبي (اختياري)<input name="tax_id" value="${S.settings.tax_id}" maxlength="40"></label></div><h3 style="margin-top:16px"><label class="check"><input type="checkbox" id="discount_on" name="discount_on" ${S.settings.discount_on === '1' && new Raw('checked')}>السماح بالخصومات</label></h3><div class="fields" data-if="discount_on">
      <label>أقصى خصم مسموح للمحلات %<input name="max_discount" inputmode="decimal" value="${S.settings.max_discount / 1000}" required></label></div><p class="muted" style="margin-top:12px">التغيير يسري على الفواتير الجديدة فقط. تغيير العملة يغيّر الاسم المعروض فقط، ولا يحوّل الأسعار المسجّلة.</p><div class="actions"><button class="primary" type="submit">حفظ</button></div></form></section>
    <section class="card" id="sh"><h2>المحلات وحساباتها</h2>${table(['المحل', 'الهاتف', 'اسم المستخدم', 'الحساب', ''], shops.map((s) => [s.name, h`<span class="num">${s.phone}</span>`, h`<span class="num">${s.username}</span>`, pill(s.enabled ? ['مفعّل', 'good'] : ['بلا كلمة مرور', 'warn']), h`<button class="small" data-id="${s.id}">تعديل</button>`]))}</section>`}
    ${isAdmin() && h`<section class="card"><h2>النسخ الاحتياطي</h2><div class="pad"><p>ينزّل ملفاً فيه كل بيانات النظام. نزّله بانتظام واحفظه في مكان آمن.</p><div class="actions"><a class="button" id="backup" href="/api/backup" download>تنزيل نسخة احتياطية</a></div></div></section>`}
    <section class="card"><h2>تغيير كلمة المرور</h2><form id="pw" class="pad"><div class="fields"><label>الحالية<input name="current" type="password" autocomplete="current-password" required></label><label>الجديدة (8 أحرف على الأقل)<input name="password" type="password" autocomplete="new-password" minlength="8" required></label></div><div class="actions"><button class="primary" type="submit">تغيير</button></div></form></section>`);
  onSubmit($('#pw', el), async (f) => { await api('password', 'POST', f); login(); toast('تغيّرت كلمة المرور، سجّل الدخول من جديد'); });
  if (!isAdmin()) return;
  const other = () => { const on = !$('#cur', el).value; $('#other', el).hidden = !on; $('#other input', el).required = on; };
  $('#cur', el).onchange = other; other();
  const sum = () => { const v = toMilli($('[name=tax_rate]', el).value) + toMilli($('[name=tax_rate2]', el).value); $('#taxsum', el).innerHTML = out(Number.isNaN(v) ? '' : pct(v)); };
  $$('[name^=tax_rate]', el).forEach((i) => { i.oninput = sum; }); sum();
  const toggle = () => $$('[data-if]', el).forEach((x) => { x.hidden = !$(`#${x.dataset.if}`, el).checked; });
  $$('.check input', el).forEach((c) => { c.onchange = toggle; }); toggle();
  onSubmit($('#co', el), async (f) => { 
    const tax_rate = toMilli(f.tax_rate), tax_rate2 = toMilli(f.tax_rate2), max_discount = toMilli(f.max_discount);
    if ([tax_rate, tax_rate2, max_discount].some((v) => !(v <= 1e5))) throw new Error('أدخل نسبة بين 0 و 100');
    await api('settings', 'PUT', { company: f.company, currency: f.currency || f.other, tax_id: f.tax_id, tax_on: Boolean(f.tax_on), discount_on: Boolean(f.discount_on), tax_name: f.tax_name, tax_name2: f.tax_name2, tax_rate, tax_rate2, tax_inclusive: f.tax_inclusive === '1', max_discount });
    toast('تم الحفظ'); await render(); });
  $('#sh', el).onclick = (e) => {
    const s = shops.find((x) => x.id === Number(e.target.dataset.id)); if (!s) return;
    open(h`<h2>${s.name}</h2><form><div class="fields"><label>اسم المحل<input name="name" value="${s.name}" required></label><label>الهاتف<input name="phone" value="${s.phone}"></label><label>كلمة مرور جديدة لـ ${s.username}<input name="password" type="password" minlength="8" autocomplete="new-password" placeholder="${s.enabled ? 'اتركها فارغة للإبقاء عليها' : '8 أحرف على الأقل'}"></label></div><div class="actions"><button type="button" data-close>إلغاء</button><button class="primary" type="submit">حفظ</button></div></form>`);
    onSubmit($('form', dialog), async (f) => { await api(`shops/${s.id}`, 'PUT', f); toast('تم الحفظ'); await render(); });
  };
}

start();
