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
const money = (v) => h`<span class="num">${mf.format((v ?? 0) / 1000)}</span>`;
const cur = () => S.settings.currency;
const pad = (x) => String(x).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const when = (ts) => { const d = new Date(ts); return h`<span class="num">${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}</span>`; };
const daysAgo = (k) => { const d = new Date(); d.setDate(d.getDate() - k); return ymd(d); };
const digits = (s) => String(s).replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 1632).replace(/٫/g, '.').trim();
const toInt = (s) => (/^\d+$/.test(digits(s)) ? Number(digits(s)) : NaN);
const toMilli = (s) => (/^\d+(\.\d{1,3})?$/.test(digits(s)) ? Math.round(Number(digits(s)) * 1000) : NaN);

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
function monthChart(months) {
  const W = 520, H = 240, L = 46, B = 28, T = 22, max = niceMax(Math.max(4, ...months.flatMap((m) => [m.incoming, m.outgoing])));
  const y = (v) => T + (H - B - T) * (1 - Math.max(0, v) / max), slot = (W - L) / months.length, bw = 22;
  const col = (x, v, c) => { const top = y(v), r = Math.min(4, H - B - top); return v > 0 && h`<path fill="${c}" d="M${x} ${H - B}V${top + r}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}V${H - B}z"/>`; };
  const last = months.length - 1;
  return h`<div class="legend"><span><i style="background:${PALETTE[0]}"></i>وارد</span><span><i style="background:${PALETTE[1]}"></i>منصرف</span></div>
  <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="الوارد والمنصرف بالوحدات خلال آخر ستة أشهر">
  ${[0, 0.25, 0.5, 0.75, 1].map((f) => h`<line x1="${L}" x2="${W}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="#dde4ef"/><text x="${L - 8}" y="${y(max * f) + 4}" text-anchor="end">${nf.format(max * f)}</text>`)}
  ${months.map((m, i) => { const cx = L + slot * (i + 0.5), name = MONTHS[Number(m.month.slice(5)) - 1];
    return h`<g data-tip="${name} ${m.month.slice(0, 4)}\nوارد: ${nf.format(m.incoming)}\nمنصرف: ${nf.format(m.outgoing)}"><rect x="${cx - slot / 2}" y="${T}" width="${slot}" height="${H - T}" fill="transparent"/>
    ${col(cx - bw - 1, m.incoming, PALETTE[0])}${col(cx + 1, m.outgoing, PALETTE[1])}<text x="${cx}" y="${H - 8}" text-anchor="middle">${name}</text>
    ${i === last && h`<text class="v" x="${cx - 3}" y="${y(m.incoming) - 5}" text-anchor="end">${nf.format(m.incoming)}</text><text class="v" x="${cx + 3}" y="${y(m.outgoing) - 5}">${nf.format(m.outgoing)}</text>`}</g>`; })}</svg>`;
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
    const m = d.months.at(-1), tile = (c, ic, v, t, s) => h`<div class="tile" style="background:${c}">${icon(ic)}<div><b>${v}</b>${t}<small>${s}</small></div></div>`;
    const top = r?.shops[0]?.revenue || 1;
    box.innerHTML = out(h`<div class="tiles">
      ${tile('#1b63b8', 'box', n(d.products), 'الأصناف', 'صنف فعّال')}
      ${tile('#0b7a3b', 'in', n(m.incoming), 'الوارد', 'وحدة هذا الشهر')}
      ${tile('#a85f00', 'out', n(m.outgoing), 'المنصرف', 'وحدة هذا الشهر')}
      ${tile('#0b5d4b', 'coins', n(Math.round((d.value + (loc ? 0 : d.transit)) / 1000)), `قيمة المخزون (${cur()})`, isAdmin() ? (loc ? 'بسعر التكلفة' : 'بسعر التكلفة، مع ما في الطريق') : 'بسعر البيع')}
      ${loc !== 1 && tile('#0b2a5b', 'receipt', money(d.today.v), `مبيعات اليوم (${cur()})`, h`${n(d.today.n)} فاتورة`)}</div>
    <div class="grid">
      <section class="card c5 wide"><h2>${icon('chart')}حركة المخزون (وحدات)</h2><div class="pad">${monthChart(d.months)}</div></section>
      <section class="card c4"><h2>${icon('box')}توزيع الأصناف</h2><div class="pad">${donut(d.categories)}</div></section>
      <section class="card c3"><h2>${icon('bell')}مستوى المخزون</h2><div class="pad">${gauge(d.health)}</div></section>
      <section class="card c5 wide"><h2 class="alert">${icon('bell')}تنبيهات إعادة الطلب<a href="#alerts">عرض الكل</a></h2>${table(['الصنف', 'الموقع', 'الرصيد', 'الحد'], d.alerts.map((a) => [a.name, a.location, h`<span class="pill bad">${n(a.qty)}</span>`, n(a.min)]), 'لا توجد تنبيهات حالياً')}</section>
      <section class="card c7 wide"><h2>${icon('move')}آخر الحركات<a href="#movements">عرض الكل</a></h2>${table(['التاريخ', 'النوع', 'الصنف', 'الكمية', 'الموقع'], d.recent.map((x) => [when(x.ts), pill(TYPES[x.type]), x.name, n(x.qty), x.location]), 'لا توجد حركات بعد')}</section>
      ${r && h`<section class="card" style="grid-column:1/-1"><h2>${icon('receipt')}مبيعات المحلات خلال 30 يوماً (${cur()})</h2><div class="pad bars">${r.shops.map((s) => h`<span>${s.name}</span><div data-tip="${s.name}\n${s.invoices} فاتورة"><i style="width:${Math.max(0, (s.revenue / top) * 100)}%"></i></div>${money(s.revenue)}`)}</div></section>`}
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
    rows.innerHTML = out(list.length ? h`<div class="scroll"><table><thead><tr><th>الصنف</th><th>${mode === 'sale' ? 'المتوفر' : 'في المستودع'}</th><th>الكمية</th>${mode === 'purchase' && h`<th>تكلفة الوحدة</th>`}${mode === 'sale' && h`<th>السعر</th><th>المجموع</th>`}<th></th></tr></thead><tbody>${list.map((l, i) => h`<tr><td class="wrap">${l.p.name} <span class="muted">${l.p.unit}</span></td><td>${n(left(l.p))}</td>
      <td><input data-q="${i}" inputmode="numeric" value="${l.qty}" aria-label="كمية ${l.p.name}"></td>${mode === 'purchase' && h`<td><input data-c="${i}" inputmode="decimal" value="${l.cost}" aria-label="تكلفة ${l.p.name}"></td>`}
      ${mode === 'sale' && h`<td>${money(l.p.price)}</td><td data-t="${i}">${money((toInt(l.qty) || 0) * l.p.price)}</td>`}<td><button type="button" class="small danger" data-x="${i}">حذف</button></td></tr>`)}</tbody></table></div>` : empty('لم تُضف أصنافاً بعد'));
    onChange(list);
  }
  function add(p) {
    const l = list.find((x) => x.p.id === p.id);
    if (l) l.qty = String((toInt(l.qty) || 0) + 1); else list.push({ p, qty: '1', cost: String((p.cost ?? 0) / 1000) });
    find.value = ''; hide(); draw(); find.focus();
  }
  function search() {
    const t = digits(find.value).toLowerCase();
    hits = t ? products.filter((p) => p.active && (p.name.toLowerCase().includes(t) || p.sku.toLowerCase().includes(t))).slice(0, 12) : [];
    sel = 0; show();
  }
  function show() {
    ul.hidden = !find.value.trim(); find.setAttribute('aria-expanded', String(!ul.hidden));
    ul.innerHTML = out(hits.length ? hits.map((p, i) => h`<li role="option" data-i="${i}" aria-selected="${i === sel}"><span>${p.name} <span class="muted num">${p.sku}</span></span><span class="muted">${n(left(p))}</span></li>`) : h`<li class="muted">لا يوجد صنف مطابق</li>`);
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
    if (t.dataset.q) { const l = list[t.dataset.q]; l.qty = t.value; const c = $(`[data-t="${t.dataset.q}"]`, rows); if (c) c.innerHTML = out(money((toInt(l.qty) || 0) * l.p.price)); }
    if (t.dataset.c) list[t.dataset.c].cost = t.value;
    onChange(list);
  };
  rows.onclick = (e) => { const x = e.target.dataset.x; if (x) { list.splice(x, 1); draw(); } };
  draw();
  return () => {
    if (!list.length) throw new Error('أضف صنفاً واحداً على الأقل');
    return list.map((l) => {
      const qty = toInt(l.qty), item = { product_id: l.p.id, qty };
      if (!(qty > 0)) throw new Error(`أدخل كمية صحيحة لـ «${l.p.name}»`);
      if (mode === 'purchase') { item.cost = toMilli(l.cost); if (Number.isNaN(item.cost)) throw new Error(`أدخل تكلفة صحيحة لـ «${l.p.name}»`); }
      return item;
    });
  };
}

// ---------- البيع ----------
async function pos(el) {
  const products = await api('products');
  el.innerHTML = out(h`<section class="card" style="overflow:visible"><div class="pad"><div id="lines"></div><div class="actions" style="align-items:center"><span class="total" id="sum" style="margin-inline-end:auto"></span><button class="primary" id="pay">تسجيل البيع</button></div></div></section>`);
  let total = 0;
  const get = lineEditor($('#lines', el), products, 'sale', [], (l) => { total = l.reduce((a, x) => a + (toInt(x.qty) || 0) * x.p.price, 0); $('#sum', el).innerHTML = out(h`${money(total)} ${cur()}`); });
  $('#pay', el).onclick = (e) => run(e.target, async () => { const { id } = await api('sales', 'POST', { items: get(), total }); toast(`سُجّلت الفاتورة رقم ${id}`); await pos(el); await saleDialog(id); });
  $('#find', el).focus();
}
async function saleDialog(id) {
  const s = await api(`sales/${id}`), back = s.items.reduce((a, i) => a + i.returned * i.price, 0), can = s.items.some((i) => i.returned < i.qty);
  open(h`<h2>${S.settings.company}</h2><p>${s.location} <span class="num">${s.phone}</span></p><p class="muted">فاتورة رقم ${n(s.id)} بتاريخ ${when(s.ts)}</p>
    <div class="scroll"><table><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>المجموع</th>${back > 0 && h`<th>مرتجع</th>`}</tr></thead><tbody>${s.items.map((i) => h`<tr><td class="wrap">${i.name}</td><td>${n(i.qty)}</td><td>${money(i.price)}</td><td>${money(i.qty * i.price)}</td>${back > 0 && h`<td>${n(i.returned)}</td>`}</tr>`)}</tbody></table></div>
    <p class="total">${money(s.total)} ${cur()}</p>${back > 0 && h`<p>قيمة المرتجع: ${money(back)} ${cur()}</p>`}
    <div class="actions noprint">${can && h`<button class="danger" id="ret">إرجاع أصناف</button>`}<button id="print">طباعة</button><button class="primary" data-close>إغلاق</button></div>`);
  $('#print').onclick = () => print();
  if (can) $('#ret').onclick = () => {
    open(h`<h2>إرجاع من الفاتورة ${n(id)}</h2><p class="muted">تعود الكمية إلى مخزون ${s.location}.</p><form>${table(['الصنف', 'يمكن إرجاعه', 'كمية المرتجع'], s.items.filter((i) => i.returned < i.qty).map((i) => [i.name, n(i.qty - i.returned), h`<input name="${i.product_id}" inputmode="numeric" value="0" aria-label="مرتجع ${i.name}">`]))}
      <div class="actions"><button type="button" data-close>إلغاء</button><button class="primary" type="submit">تأكيد الإرجاع</button></div></form>`);
    onSubmit($('form', dialog), async (f) => {
      const items = Object.entries(f).map(([k, v]) => ({ product_id: Number(k), qty: toInt(v) }));
      if (items.some((i) => Number.isNaN(i.qty))) throw new Error('أدخل أعداداً صحيحة');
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
    $('#t', el).innerHTML = out(h`${table(['رقم', 'التاريخ', 'المحل', 'الوحدات', `المبلغ (${cur()})`, 'المرتجع', ''], rows.map((s) => [n(s.id), when(s.ts), s.location, n(s.qty), money(s.total), s.refunded ? money(s.refunded) : '', h`<button class="small" data-id="${s.id}">عرض</button>`]), 'لا توجد فواتير في هذه الفترة')}${rows.length === 300 && h`<p class="pad muted">تظهر أحدث 300 فاتورة. ضيّق الفترة لرؤية الأقدم.</p>`}`);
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
      <td>${n(p.warehouse)}</td><td>${n(isAdmin() ? p.total : p.qty)}</td>${isAdmin() && h`<td><button class="small" data-stock="${p.id}">الأرصدة والجرد</button> <button class="small" data-edit="${p.id}">تعديل</button></td>`}</tr>`)}</tbody></table></div>`);
  };
  $('#s', el).oninput = draw; draw();
  $('#csv', el).onclick = () => (isAdmin()
    ? csv('stock', ['الرمز', 'الصنف', 'التصنيف', 'الوحدة', 'التكلفة', 'السعر', ...S.locations.map((l) => l.name)], list.map((p) => [p.sku, p.name, p.category, p.unit, p.cost / 1000, p.price / 1000, ...S.locations.map((l) => p.stock[l.id] ?? 0)]))
    : csv('stock', ['الرمز', 'الصنف', 'التصنيف', 'الوحدة', 'السعر', 'رصيد المحل'], list.map((p) => [p.sku, p.name, p.category, p.unit, p.price / 1000, p.qty])));
  if (!isAdmin()) return;
  $('#new', el).onclick = () => productForm(list);
  $('#t', el).onclick = ({ target: { dataset: d } }) => { const p = list.find((x) => x.id === Number(d.edit || d.stock)); if (d.edit) productForm(list, p); if (d.stock) stockDialog(p); };
}
function productForm(list, p) {
  const f = (name, label, value, extra = '') => h`<label>${label}<input name="${name}" value="${value}" required ${new Raw(extra)}></label>`;
  open(h`<h2>${p ? 'تعديل صنف' : 'صنف جديد'}</h2><form><div class="fields">${f('name', 'اسم الصنف', p?.name)}${f('sku', 'الرمز / الباركود', p?.sku)}${f('category', 'التصنيف', p?.category, 'list="cats"')}${f('unit', 'الوحدة', p?.unit ?? 'قطعة')}
    ${!p && f('cost', `التكلفة (${cur()})`, '0', 'inputmode="decimal"')}${f('price', `سعر البيع (${cur()})`, p ? p.price / 1000 : '', 'inputmode="decimal"')}${f('min_warehouse', 'الحد الأدنى في المستودع', p?.min_warehouse ?? 0, 'inputmode="numeric"')}${f('min_shop', 'الحد الأدنى في كل محل', p?.min_shop ?? 0, 'inputmode="numeric"')}
    ${p && h`<label>الحالة<select name="active"><option value="1">فعّال</option><option value="0" ${!p.active && new Raw('selected')}>موقوف</option></select></label>`}</div><datalist id="cats">${[...new Set(list.map((x) => x.category))].map((c) => h`<option value="${c}">`)}</datalist>
    <p class="muted">${p ? 'التكلفة تُحسب تلقائياً من المشتريات. ' : 'يبدأ الرصيد من صفر؛ أدخل الكميات من شاشة المشتريات. '}الحد الأدنى صفر يعني بلا تنبيه.</p>
    <div class="actions"><button type="button" data-close>إلغاء</button><button class="primary" type="submit">حفظ</button></div></form>`);
  onSubmit($('form', dialog), async (d) => {
    const b = { ...d, sku: digits(d.sku), price: toMilli(d.price), min_warehouse: toInt(d.min_warehouse), min_shop: toInt(d.min_shop), active: d.active !== '0' };
    if (!p) b.cost = toMilli(d.cost);
    if ([b.price, b.min_warehouse, b.min_shop, b.cost ?? 0].some(Number.isNaN)) throw new Error('تحقق من الأرقام المدخلة');
    await api(p ? `products/${p.id}` : 'products', p ? 'PUT' : 'POST', b); toast('تم الحفظ'); await render();
  });
}
function stockDialog(p) {
  open(h`<h2>أرصدة ${p.name}</h2>${table(['الموقع', 'الرصيد المسجّل'], S.locations.map((l) => [l.name, n(p.stock[l.id])]))}
    <h2 style="margin-top:20px">تسجيل جرد</h2><form><div class="fields"><label>الموقع${locSelect('al')}</label><label>العدد الفعلي<input name="counted" inputmode="numeric" required></label><label>السبب<input name="note" required placeholder="جرد دوري، تلف، فقدان"></label></div>
    <div class="actions"><button type="button" data-close>إغلاق</button><button class="primary" type="submit">تصحيح الرصيد</button></div></form>`);
  onSubmit($('form', dialog), async (f) => {
    const counted = toInt(f.counted); if (Number.isNaN(counted)) throw new Error('أدخل عدداً صحيحاً');
    const { diff } = await api('adjust', 'POST', { product_id: p.id, location_id: Number(f.location_id), counted, note: f.note });
    toast(diff ? `صُحّح الرصيد، الفرق ${diff}` : 'الرصيد مطابق، لا فرق'); await render();
  });
}

// ---------- الطلبات ----------
async function ordersView(el) {
  const rows = await api('orders');
  el.innerHTML = out(h`<div class="bar"><button class="primary" id="new">${isAdmin() ? 'تزويد محل' : 'طلب بضاعة'}</button></div><section class="card">${table(['رقم', 'التاريخ', 'المحل', 'الحالة', 'الأصناف', 'المطلوب', 'المُرسل', 'المُستلم', ''], rows.map((o) => [n(o.id), when(o.created), o.location, pill(STATUS[o.status]), n(o.lines), n(o.requested), o.shipped != null && n(o.shipped), o.received != null && h`${n(o.received)} ${o.received < o.shipped && pill([`عجز ${o.shipped - o.received}`, 'bad'])}`, h`<button class="small" data-id="${o.id}">${(isAdmin() ? o.status === 'pending' : o.status === 'shipped') ? 'مراجعة' : 'عرض'}</button>`]), 'لا توجد طلبات بعد')}</section>`);
  $('#new', el).onclick = (e) => run(e.target, () => newOrder());
  $('.card', el).onclick = (e) => { if (e.target.dataset.id) run(e.target, () => orderDialog(e.target.dataset.id)); };
  if (prefill) { const p = prefill; prefill = null; await newOrder(p); }
}
async function newOrder({ location_id, items = [] } = {}) {
  const products = await api('products');
  open(h`<h2>${isAdmin() ? 'تزويد محل' : 'طلب بضاعة من المستودع'}</h2><form><div class="fields">${isAdmin() && h`<label>المحل${locSelect('ol', null, 'shop')}</label>`}<label>ملاحظة (اختياري)<input name="note" maxlength="300"></label></div><div id="lines" style="margin-top:12px"></div>
    <div class="actions"><button type="button" data-close>إلغاء</button><button class="primary" type="submit">${isAdmin() ? 'متابعة إلى الإرسال' : 'إرسال الطلب'}</button></div></form>`);
  if (location_id && isAdmin()) $('#ol').value = location_id;
  const get = lineEditor($('#lines', dialog), products, 'order', items.map((i) => ({ p: products.find((p) => p.id === i.product_id), qty: String(i.qty) })));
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
    <form>${table(['الصنف', ship && 'في المستودع', 'المطلوب', !ship && 'المُرسل', recv ? 'وصل فعلاً' : ship ? 'سيُرسل' : 'المُستلم'].filter(Boolean), o.items.map((i) => [i.name, ship && n(i.available), n(i.requested), !ship && (i.shipped == null ? '' : n(i.shipped)),
      edit ? h`<input name="${i.product_id}" inputmode="numeric" value="${ship ? Math.min(i.requested, i.available) : i.shipped}" aria-label="كمية ${i.name}">` : i.received == null ? '' : n(i.received)].filter((x) => x !== false)))}
    <div class="actions">${o.status === 'pending' && h`<button type="button" class="danger" id="no">${isAdmin() ? 'رفض الطلب' : 'إلغاء الطلب'}</button>`}<button type="button" data-close>إغلاق</button>${edit && h`<button class="primary" type="submit">${ship ? 'إرسال إلى المحل' : 'تأكيد الاستلام'}</button>`}</div></form>`);
  if ($('#no')) $('#no').onclick = (e) => run(e.target, async () => { await api(`orders/${id}/close`, 'POST'); toast(isAdmin() ? 'رُفض الطلب' : 'أُلغي الطلب'); await render(); });
  if (edit) onSubmit($('form', dialog), async (f) => {
    const items = Object.entries(f).map(([k, v]) => ({ product_id: Number(k), qty: toInt(v) }));
    if (items.some((i) => Number.isNaN(i.qty))) throw new Error('أدخل أعداداً صحيحة');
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
  const get = lineEditor($('#lines', dialog), products, 'purchase', items.map((i) => { const p = products.find((x) => x.id === i.product_id); return { p, qty: String(i.qty), cost: String(p.cost / 1000) }; }),
    (l) => { $('#sum', dialog).innerHTML = out(h`${money(l.reduce((a, x) => a + (toInt(x.qty) || 0) * (toMilli(x.cost) || 0), 0))} ${cur()}`); });
  onSubmit($('form', dialog), async (f) => { await api('purchases', 'POST', { supplier: f.supplier, items: get() }); toast('أُضيفت البضاعة إلى المستودع'); await render(); });
}

// ---------- الحركات والتنبيهات والتقارير ----------
async function movementsView(el) {
  el.innerHTML = out(h`<div class="bar">${isAdmin() && h`<label>الموقع${locSelect('loc', 'كل المواقع')}</label>`}<label>النوع<select id="type"><option value="">كل الأنواع</option>${Object.entries(TYPES).filter(([k]) => isAdmin() || !['purchase', 'transfer_out'].includes(k)).map(([k, [t]]) => h`<option value="${k}">${t}</option>`)}</select></label>${rangeFields(30)}</div><section class="card" id="t"></section>`);
  await filters(el, async () => {
    const rows = await api(`movements?${params(el)}`);
    $('#t', el).innerHTML = out(h`${table(['التاريخ', 'النوع', 'الصنف', 'الكمية', 'الموقع', 'المرجع', 'ملاحظة', 'المستخدم'], rows.map((m) => [when(m.ts), pill(TYPES[m.type]), m.name, n(m.qty), m.location, h`<span class="num">${m.ref}</span>`, m.note, m.username]), 'لا توجد حركات في هذه الفترة')}${rows.length === 300 && h`<p class="pad muted">تظهر أحدث 300 حركة. ضيّق الفترة لرؤية الأقدم.</p>`}`);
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
      ${table(['الصنف', 'الرصيد', 'الحد الأدنى', 'الحالة'], r.map((a) => [a.name, n(a.qty), n(a.min), pill(a.qty ? ['يحتاج طلب', 'warn'] : ['نفد', 'bad'])]))}`; }) : empty('كل الأرصدة فوق الحد الأدنى'));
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
  const cols = [['qty', 'الوحدات', n], ['revenue', 'صافي المبيعات', money], ...(isAdmin() ? [['profit', 'الربح الإجمالي', money]] : [])];
  let r;
  await filters(el, async () => {
    r = await api(`reports?${params(el)}`);
    const sum = (rows, k) => rows.reduce((a, x) => a + x[k], 0);
    const block = (title, head, rows) => h`<h2>${title} (${cur()})</h2>${rows.length ? h`<div class="scroll"><table><thead><tr><th>${head}</th>${cols.map((c) => h`<th>${c[1]}</th>`)}</tr></thead><tbody>${rows.map((x) => h`<tr><td>${x.name}</td>${cols.map(([k, , f]) => h`<td>${f(x[k])}</td>`)}</tr>`)}</tbody>${rows.length > 1 && h`<tfoot><tr><td>الإجمالي</td>${cols.map(([k, , f]) => h`<td>${f(sum(rows, k))}</td>`)}</tr></tfoot>`}</table></div>` : empty('لا توجد مبيعات في هذه الفترة')}`;
    $('#a', el).innerHTML = out(block('المبيعات حسب المحل', 'المحل', r.shops)); $('#b', el).innerHTML = out(block('المبيعات حسب الصنف', 'الصنف', r.products));
  });
  $('#csv', el).onclick = () => { const row = (t) => (x) => [t, x.name, x.qty, ...cols.slice(1).map(([k]) => x[k] / 1000)]; csv('report', ['القسم', 'الاسم', ...cols.map((c) => c[1])], [...r.shops.map(row('محل')), ...r.products.map(row('صنف'))]); };
}

// ---------- الإعدادات ----------
const CURRENCIES = ['دينار أردني', 'شيكل', 'دولار أمريكي', 'يورو', 'ريال سعودي', 'درهم إماراتي', 'دينار كويتي', 'ريال قطري', 'دينار بحريني', 'ريال عماني', 'جنيه مصري', 'دينار عراقي', 'ليرة سورية', 'ليرة لبنانية', 'ريال يمني', 'دينار ليبي', 'دينار تونسي', 'دينار جزائري', 'درهم مغربي', 'جنيه سوداني', 'ليرة تركية'];
async function settingsView(el) {
  const shops = isAdmin() ? await api('shops') : [];
  el.innerHTML = out(h`${isAdmin() && h`<section class="card"><h2>بيانات الشركة</h2><form id="co" class="pad"><div class="fields"><label>اسم الشركة<input name="company" value="${S.settings.company}" required></label><label>العملة<select id="cur" name="currency">${CURRENCIES.map((c) => h`<option ${c === cur() && new Raw('selected')}>${c}</option>`)}<option value="" ${!CURRENCIES.includes(cur()) && new Raw('selected')}>عملة أخرى</option></select></label>
      <label id="other">اسم العملة<input name="other" value="${!CURRENCIES.includes(cur()) && cur()}" maxlength="30"></label></div><p class="muted">تغيير العملة يغيّر الاسم المعروض فقط، ولا يحوّل الأسعار المسجّلة.</p><div class="actions"><button class="primary" type="submit">حفظ</button></div></form></section>
    <section class="card" id="sh"><h2>المحلات وحساباتها</h2>${table(['المحل', 'الهاتف', 'اسم المستخدم', 'الحساب', ''], shops.map((s) => [s.name, h`<span class="num">${s.phone}</span>`, h`<span class="num">${s.username}</span>`, pill(s.enabled ? ['مفعّل', 'good'] : ['بلا كلمة مرور', 'warn']), h`<button class="small" data-id="${s.id}">تعديل</button>`]))}</section>`}
    <section class="card"><h2>تغيير كلمة المرور</h2><form id="pw" class="pad"><div class="fields"><label>الحالية<input name="current" type="password" autocomplete="current-password" required></label><label>الجديدة (8 أحرف على الأقل)<input name="password" type="password" autocomplete="new-password" minlength="8" required></label></div><div class="actions"><button class="primary" type="submit">تغيير</button></div></form></section>`);
  onSubmit($('#pw', el), async (f) => { await api('password', 'POST', f); login(); toast('تغيّرت كلمة المرور، سجّل الدخول من جديد'); });
  if (!isAdmin()) return;
  const other = () => { const on = !$('#cur', el).value; $('#other', el).hidden = !on; $('#other input', el).required = on; };
  $('#cur', el).onchange = other; other();
  onSubmit($('#co', el), async (f) => { await api('settings', 'PUT', { company: f.company, currency: f.currency || f.other }); toast('تم الحفظ'); await render(); });
  $('#sh', el).onclick = (e) => {
    const s = shops.find((x) => x.id === Number(e.target.dataset.id)); if (!s) return;
    open(h`<h2>${s.name}</h2><form><div class="fields"><label>اسم المحل<input name="name" value="${s.name}" required></label><label>الهاتف<input name="phone" value="${s.phone}"></label><label>كلمة مرور جديدة لـ ${s.username}<input name="password" type="password" minlength="8" autocomplete="new-password" placeholder="${s.enabled ? 'اتركها فارغة للإبقاء عليها' : '8 أحرف على الأقل'}"></label></div><div class="actions"><button type="button" data-close>إلغاء</button><button class="primary" type="submit">حفظ</button></div></form>`);
    onSubmit($('form', dialog), async (f) => { await api(`shops/${s.id}`, 'PUT', f); toast('تم الحفظ'); await render(); });
  };
}

start();
