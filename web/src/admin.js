import { onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, doc, getDocFromServer, getDocsFromServer, getCountFromServer, disableNetwork, enableNetwork, onSnapshot, query, where, orderBy, limit, updateDoc, addDoc, setDoc, runTransaction } from 'firebase/firestore';
import { auth, db, call } from './fb.js';
import { mountLogin } from './login.js';
import { phoneField, bindPhone, readPhone, formatPhone as toLocal } from './phone.js';
import { AT_META, reminderPicker } from './reminders.js';
import { DEFAULT_STYLES, parseStyles, chosenStyle, styleFor } from './style.js';
import { DEFAULT_TEXTS, textToSave } from './texts.js';
import TEMPLATES from '../../docs/whatsapp-templates.json';
import { $, esc, DAYS, today, addDays, dow, fmt, fmtFull, endT, rng, money, studioEpoch, dateOfTs, timeOfTs, toast, openDialog, closeDialog, busy } from './util.js';

const A = {
  settings: { name: 'סטודיו יוגה', cancelHours: 4, bookDays: 14, trialCredits: 1, loyaltyEvery: 10, debtAfter: 10, debtMax: 5, styles: DEFAULT_STYLES, teachers: [], rooms: [] },
  classes: new Map(), sessions: new Map(), members: new Map(), products: [], orders: [],
  wk: 0, filt: 'all', dlg: null, dlgBookings: [], ordMonth: '', ordFilt: 'all',
};
let subs = [], weekUnsub = null, dlgUnsub = null;
const stop = () => { subs.forEach((u) => u()); subs = []; weekUnsub?.(); weekUnsub = null; };
const VIEWS = ['schedule', 'members', 'products', 'orders', 'notifications', 'settings'];

/* ------------------------------------------------------------------ auth -- */
function showApp(on) {
  $('gate').hidden = on;
  for (const id of ['stats', 'tabs', 'addCls', 'logout']) $(id).hidden = !on;
  if (!on) VIEWS.forEach((v) => { $('v-' + v).hidden = true; });
  else route();
}

onAuthStateChanged(auth, async (user) => {
  stop();
  if (!user) { showApp(false); mountLogin($('gate'), { title: 'כניסת מנהלות', text: 'נשלח קוד ב-SMS למספר המורשה.' }); return; }
  $('gate').innerHTML = '<p>בודקת הרשאות…</p>';
  // No answer (a weak connection) is not "not an admin": try a few times, then say what happened.
  let ok = null;
  for (let i = 0; i < 3 && ok === null; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1500));
    try { ok = (await getDocFromServer(doc(db, `admins/${user.phoneNumber}`))).exists(); } catch (e) { console.error('admin check', e); }
    if (auth.currentUser?.uid !== user.uid) return;
  }
  if (ok === null) {
    showApp(false);
    $('gate').innerHTML = '<p>לא הצלחנו לבדוק את ההרשאות. כדאי לבדוק את החיבור ולנסות שוב.</p><div class="acts"><button class="pri" id="gateRetry">ניסיון נוסף</button><a class="ghost btnlink" href="/">לאתר הלקוחות</a></div>';
    $('gateRetry').addEventListener('click', () => location.reload());
    return;
  }
  if (!ok) {
    showApp(false);
    $('gate').innerHTML = `<p>למספר <bdi dir="ltr">${esc(toLocal(user.phoneNumber))}</bdi> אין הרשאת ניהול.</p><div class="acts"><a class="pri btnlink" href="/">לאתר הלקוחות</a><button class="ghost" id="logout2">יציאה</button></div>`;
    return;
  }
  $('who').textContent = `מחוברת: ${toLocal(user.phoneNumber)}`;
  showApp(true);
  subs.push(onSnapshot(doc(db, 'settings/studio'), { includeMetadataChanges: true }, (s) => {
    if (!s.exists() && s.metadata.fromCache) return; // a weak connection, not "no settings"
    A.settings = { ...A.settings, ...(s.data() || {}) }; brand(); renderSettings(); renderAll(); }));
  subs.push(onSnapshot(doc(db, 'settings/messages'), { includeMetadataChanges: true }, (s) => { if (s.exists() || !s.metadata.fromCache) renderNotifs(s.data() || {}); }, (e) => console.error('messages', e)));
  if (!(import.meta.env.DEV && localStorage.__stallTest)) subs.push(onSnapshot(collection(db, 'classes'), (q) => { A.classes = new Map(q.docs.map((d) => [d.id, { id: d.id, ...d.data() }])); markLoaded(); renderAll(); }, (e) => console.error('classes', e)));
  subs.push(onSnapshot(collection(db, 'members'), (q) => { A.members = new Map(q.docs.map((d) => [d.id, { id: d.id, ...d.data() }])); renderAll(); if (!$('v-members').hidden) loadVisits(true); }));
  subs.push(onSnapshot(collection(db, 'admins'), (q) => { A.admins = q.docs.map((d) => ({ phone: d.id, ...d.data() })); renderAdmins(); }, (e) => console.error('admins', e)));
  subs.push(onSnapshot(doc(db, 'settings/texts'), { includeMetadataChanges: true }, (s) => { if (s.exists() || !s.metadata.fromCache) renderTexts(s.data() || {}); }, (e) => console.error('texts', e)));
  subs.push(onSnapshot(doc(db, 'bot/config'), { includeMetadataChanges: true }, (s) => { if (s.exists() || !s.metadata.fromCache) renderBot(s.data() || {}); }, (e) => console.error('bot', e)));
  subs.push(onSnapshot(query(collection(db, 'chats'), where('needsReply', '==', true)), (q) => renderBotWait(q.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => console.error('chats', e)));
  subs.push(onSnapshot(collection(db, 'products'), (q) => { A.products = q.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 99) - (b.order ?? 99)); renderAll(); }));
  subs.push(onSnapshot(query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(300)), (q) => { A.orders = q.docs.map((d) => ({ id: d.id, ...d.data() })); renderOrders(); }));
  watchWeek();
  watchdog(user);
});

/* The live listeners sometimes never deliver their first snapshot (the page sat on an empty
 * "השבוע" until a refresh). If the classes haven't arrived after a few seconds, reconnect and
 * load the essentials directly; give up quietly once they are in. */
let loaded = false, dogTimer = null;
function watchdog(user, tries = 0) {
  clearTimeout(dogTimer);
  loaded = false;
  $('week').innerHTML = '<p class="loading">טוען את מערכת השעות…</p>';
  dogTimer = setTimeout(async () => {
    if (loaded || auth.currentUser?.uid !== user.uid) return;
    try {
      await disableNetwork(db); await enableNetwork(db);
      const ws = weekStart();
      const [cl, se, st] = await Promise.all([getDocsFromServer(collection(db, 'classes')),
        getDocsFromServer(query(collection(db, 'sessions'), where('date', '>=', ws), where('date', '<=', addDays(ws, 6)))),
        getDocFromServer(doc(db, 'settings/studio'))]);
      if (auth.currentUser?.uid !== user.uid) return;
      if (!loaded) {
        A.classes = new Map(cl.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
        A.sessions = new Map(se.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
        A.settings = { ...A.settings, ...(st.data() || {}) };
        markLoaded(); brand(); renderSettings(); renderAll();
      }
    } catch (e) {
      console.error(e);
      if (tries < 2) watchdog(user, tries + 1);
      else $('week').innerHTML = '<p class="loading">לא הצלחנו לטעון. <button class="link" onclick="location.reload()">רענון</button></p>';
    }
  }, 6000);
}
function markLoaded() { loaded = true; clearTimeout(dogTimer); }

// Same wordmark as the customer site: the studio name without its trailing "יוגה".
function brand() { const n = A.settings.name || ''; $('brandMain').textContent = n.replace(/\s*יוגה\s*$/, '') || n || 'לילינבלום 8'; }
/* --------------------------------------------------------------- routing -- */
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'schedule';
  VIEWS.forEach((x) => { $('v-' + x).hidden = x !== v; });
  document.querySelectorAll('nav.tabs a').forEach((a) => a.removeAttribute('aria-current'));
  document.querySelector(`nav.tabs a[href="#${v}"]`)?.setAttribute('aria-current', 'page');
  if (v === 'members') loadVisits();
}
addEventListener('hashchange', () => { if (!$('tabs').hidden) route(); });

/* ----------------------------------------------------------------- dates -- */
function weekStart() {
  const t = today(), d = dow(t);
  return addDays(t, (d === 6 ? 1 : -d) + A.wk * 7);
}
const activeClasses = () => [...A.classes.values()].filter((c) => c.active !== false);
/** Weekly classes run on their weekday; one-time classes (date set) only on that date. */
const onDate = (c, d) => c.day === dow(d) && (!c.date || c.date === d);
function weekDates() {
  const ws = weekStart(), hasSat = activeClasses().some((c) => c.day === 6 && (!c.date || (c.date >= ws && c.date <= addDays(ws, 6))));
  return Array.from({ length: hasSat ? 7 : 6 }, (_, i) => addDays(ws, i));
}
function watchWeek() {
  weekUnsub?.();
  const ws = weekStart();
  weekUnsub = onSnapshot(query(collection(db, 'sessions'), where('date', '>=', ws), where('date', '<=', addDays(ws, 6))), (q) => {
    A.sessions = new Map(q.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
    renderAll();
  });
}

/* --------------------------------------------------------------- helpers -- */
function balance(m) {
  const t = today();
  const mon = m.unlimitedUntil && m.unlimitedUntil >= t;
  const credits = m.credits > 0 && m.creditsExpire && m.creditsExpire < t ? 0 : (m.credits || 0);
  return { mon, credits };
}
const debtText = (n) => `חוב של ${n === -1 ? 'כניסה אחת' : `${-n} כניסות`}`;
function needs(m) {
  const t = today(), { mon, credits } = balance(m);
  if (credits < 0) return debtText(credits); // booked through the WhatsApp assistant without an entry
  if (mon) return m.unlimitedUntil <= addDays(t, 7) ? `המנוי מסתיים ב-${fmt(m.unlimitedUntil)}` : '';
  if (credits === 0) return m.creditsExpire && m.creditsExpire < t && m.credits > 0 ? 'הכרטיסייה פגה' : 'אין כניסות';
  if (credits === 1) return 'נשארה כניסה אחת';
  if (m.creditsExpire && m.creditsExpire <= addDays(t, 10)) return `הכרטיסייה פגה ב-${fmt(m.creditsExpire)}`;
  return '';
}
const balText = (m) => { const { mon, credits } = balance(m); if (credits < 0) return (mon ? 'מנוי, ' : '') + debtText(credits); return mon ? `מנוי${credits ? ` + ${credits} כניסות` : ''}` : `${credits} כניסות`; };
const teacherOpts = (cur) => [...new Set([...(A.settings.teachers || []), cur].filter(Boolean))].map((t) => `<option ${t === cur ? 'selected' : ''}>${esc(t)}</option>`).join('') || `<option value="">${settingsIn ? 'אין מורות ברשימה. מוסיפים בהגדרות' : 'הרשימה עוד נטענת, נסי שוב בעוד רגע'}</option>`;
function occ(date, c) {
  const s = A.sessions.get(`${date}_${c.id}`);
  return { s, cap: s?.cap ?? c.cap, count: s?.count ?? 0, wait: s?.waitCount ?? 0, cancelled: !!s?.cancelled, teacher: s?.teacher ?? c.teacher };
}

/* ---------------------------------------------------------------- render -- */
// One failing part must not leave the others (the week grid above all) blank.
function renderAll() {
  for (const f of [renderStats, renderWeek, renderMembers, renderProducts, renderOrders, () => A.admins && renderAdmins(), () => A.dlg && renderSessionLists()]) {
    try { f(); } catch (e) { console.error(e); }
  }
}

function renderStats() {
  let n = 0, booked = 0, cap = 0;
  for (const d of weekDates()) for (const c of activeClasses().filter((c) => onDate(c, d))) {
    const o = occ(d, c);
    if (o.cancelled) continue;
    n++; booked += o.count; cap += o.cap;
  }
  const warn = [...A.members.values()].filter(needs).length;
  const items = [[n, 'שיעורים בשבוע'], [booked, 'הרשמות'], [cap ? Math.round((booked / cap) * 100) + '%' : '–', 'תפוסה'], [warn, 'דורשות טיפול']];
  $('stats').innerHTML = items.map((x, i) => `<button class="stat${i === 3 && warn ? ' alert' : ''}" ${i === 3 ? 'id="goWarn"' : 'tabindex="-1"'}><b>${x[0]}</b><span>${x[1]}</span></button>`).join('');
}

function renderWeek() {
  const ds = weekDates(), t = today();
  $('wkTitle').innerHTML = (A.wk === 0 ? 'השבוע · ' : 'שבוע ') + rng(fmt(ds[0]), fmt(ds[ds.length - 1]));
  if (!loaded) { $('week').innerHTML = '<p class="loading">טוען את מערכת השעות…</p>'; return; }
  $('week').innerHTML = ds.map((date) => {
    const list = activeClasses().filter((c) => onDate(c, date)).sort((a, b) => a.time.localeCompare(b.time));
    return `<div class="day${date === t ? ' today' : ''}${date < t ? ' past' : ''}"><h3>${DAYS[dow(date)]}<small>${fmt(date)}${date === t ? ' · היום' : ''}</small></h3>${
      list.map((c) => {
        const o = occ(date, c), full = o.count >= o.cap;
        return `<button class="cls st-${styleFor(c, A.settings.styles).color}${o.cancelled ? ' x' : ''}" data-open="${date}|${esc(c.id)}"><span class="t">${rng(c.time, endT(c.time, c.dur))}</span><span class="n">${esc(c.name)}${c.date ? ' <small class="once">חד פעמי</small>' : ''}</span>
          <span class="who">${esc(o.teacher)}</span>${o.cancelled ? '<span class="occ"><em>בוטל</em></span>'
          : `<span class="meter${full ? ' full' : ''}"><i style="width:${Math.min(100, (o.count / o.cap) * 100)}%"></i></span><span class="occ"><span>${o.count}/${o.cap}</span>${full ? `<em>מלא${o.wait ? ` · ${o.wait} בהמתנה` : ''}</em>` : `<span>${o.cap - o.count} מקומות</span>`}</span>`}</button>`;
      }).join('') || '<div class="empty">אין שיעורים</div>'}</div>`;
  }).join('');
}

/** Classes each member was registered to that already took place, cancelled ones not counted (the same count that makes a regular for the
 *  debt, isRegular in functions/index.js). Counted by the database each time the tab opens; onlyNew: just members not counted yet. */
const visits = new Map();
async function loadVisits(onlyNew = false) {
  const ids = [...A.members.keys()].filter((id) => !onlyNew || !visits.has(id));
  if (!ids.length) return;
  if (onlyNew) ids.forEach((id) => visits.set(id, null)); // on its way
  const t = today(), bk = collection(db, 'bookings');
  try {
    // Today's classes one by one, since only some of them have started.
    const now = Date.now(), todays = (await getDocsFromServer(query(bk, where('date', '==', t)))).docs.map((d) => d.data())
      .filter((b) => b.status === 'booked' && studioEpoch(b.date, b.time) <= now);
    for (let i = 0; i < ids.length; i += 25) {
      await Promise.all(ids.slice(i, i + 25).map(async (id) => {
        const n = (await getCountFromServer(query(bk, where('uid', '==', id), where('status', '==', 'booked'), where('date', '<', t)))).data().count;
        visits.set(id, n + todays.filter((b) => b.uid === id).length);
      }));
      renderMembers();
    }
  } catch (e) {
    console.error('visits', e);
    ids.forEach((id) => { if (visits.get(id) === null) visits.delete(id); }); // try again next time
  }
}

function renderMembers() {
  const q = $('q').value.trim();
  const rows = [...A.members.values()]
    .filter((m) => (!q || (m.name || '').includes(q) || (q.replace(/\D/g, '').length > 2 && (m.phone || '').includes(q.replace(/\D/g, '').replace(/^0/, ''))) || toLocal(m.phone).includes(q)) && (A.filt === 'all' || needs(m)))
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'he'));
  $('memBody').innerHTML = rows.map((m) => {
    const nd = needs(m), { mon, credits } = balance(m), been = visits.get(m.id) ?? '–';
    const until = mon ? m.unlimitedUntil : credits < 0 ? null : m.creditsExpire;
    return `<tr><td class="c-main"><b>${esc(m.name || 'ללא שם')}</b>${nd ? `<br><span class="warn">${esc(nd)}</span>` : ''}<span class="mob"><bdi dir="ltr">${esc(toLocal(m.phone))}</bdi></span>${until ? `<span class="mob">בתוקף עד ${fmtFull(until)}</span>` : ''}<span class="mob">כניסות עד היום: ${been}</span></td><td class="c-hide" dir="ltr" style="text-align:end">${esc(toLocal(m.phone))}</td>
      <td class="c-end">${esc(balText(m))}</td><td class="c-hide">${been}</td><td class="c-hide">${fmtFull(until)}</td>
      <td class="c-act"><div class="row"><button data-sell="${esc(m.id)}">מכירה</button><button class="ghost" data-edit="${esc(m.id)}">עריכה</button></div></td></tr>`;
  }).join('') || `<tr><td colspan="6" class="empty">${A.members.size ? 'לא נמצאו מתאמנות' : 'עוד אין מתאמנות. הן נוספות כשהן נרשמות באתר, או בכפתור "+ מתאמנת".'}</td></tr>`;
  labelRows($('memBody'));
}

function renderProducts() {
  $('prodBody').innerHTML = A.products.map((p) => `<tr><td class="c-main"><b>${esc(p.name)}</b><span class="mob">${p.type === 'monthly' ? 'מנוי ללא הגבלה' : `כרטיסייה · ${esc(p.credits)} כניסות`} · תוקף ${esc(p.validDays)} יום</span></td><td class="c-hide">${p.type === 'monthly' ? 'מנוי' : 'כרטיסייה'}</td><td class="c-end">${money(p.price)}</td>
    <td class="c-hide">${p.type === 'monthly' ? 'ללא הגבלה' : esc(p.credits)}</td><td class="c-hide">${esc(p.validDays)} יום</td><td class="c-end2"><span class="tag ${p.active ? 'ok' : 'bad'}">${p.active ? 'מוצג' : 'מוסתר'}</span></td>
    <td class="c-act"><button class="ghost" data-prod="${esc(p.id)}">עריכה</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">אין מוצרים עדיין</td></tr>';
  labelRows($('prodBody'));
}

/* Payments: income per month (test payments left out), what was bought and how, and what didn't go through. */
const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const monthName = (ym) => `${MONTHS[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
const ordMonthOf = (o) => dateOfTs(o.paidAt || o.createdAt).slice(0, 7);
const ordMethod = (o) => o.provider === 'manual' ? (o.method || 'בקופה') : `באתר${o.payMethod ? ' · ' + o.payMethod : ''}`;
const ordProblem = (o) => o.status === 'failed' ? (/pageCode|userId|701/.test(o.error || '') ? 'תקלה בחיבור לחברת הסליקה' : 'טופס התשלום לא נפתח')
  : o.status !== 'paid' && Date.now() - o.createdAt > 3600e3 ? 'נפתח טופס תשלום ולא שולם' : '';
function ordersOfMonth() { return A.orders.filter((o) => ordMonthOf(o) === A.ordMonth); }

function renderOrders() {
  const cur = today().slice(0, 7);
  const months = [...new Set([cur, ...A.orders.map(ordMonthOf)])].sort().reverse();
  if (!months.includes(A.ordMonth)) A.ordMonth = cur;
  $('ordMonth').innerHTML = months.map((m) => `<option value="${m}"${m === A.ordMonth ? ' selected' : ''}>${monthName(m)}</option>`).join('');
  const inMonth = ordersOfMonth();
  const paid = inMonth.filter((o) => o.status === 'paid' && !o.test);
  const online = paid.filter((o) => o.provider !== 'manual');
  const sum = (l) => l.reduce((a, o) => a + (o.sum || 0), 0);
  const isCur = A.ordMonth === cur;
  $('kpis').innerHTML = `<div><b>${money(sum(paid))}</b><span>הכנסות ${isCur ? 'החודש' : 'בחודש'}</span></div><div><b>${paid.length}</b><span>מכירות</span></div>
    <div><b>${money(sum(online))}</b><span>מתוכן באתר</span></div><div><b>${money(sum(paid) - sum(online))}</b><span>בקופה</span></div>`;
  const rows = inMonth.filter((o) => A.ordFilt === 'all' || (A.ordFilt === 'paid' ? o.status === 'paid' : o.status !== 'paid'));
  const label = (o) => o.status === 'paid' ? '<span class="tag ok">שולם</span>' : o.status === 'failed' ? '<span class="tag bad">נכשל</span>'
    : Date.now() - o.createdAt > 3600e3 ? '<span class="tag">לא הושלם</span>' : '<span class="tag">ממתין</span>';
  const note = (o) => {
    const bits = [];
    if (o.test) bits.push('<span class="tag">בדיקה</span>');
    if (o.status === 'paid' && o.asmachta) bits.push(`<small class="muted">אסמכתא ${esc(o.asmachta)}${o.cardSuffix ? ` · כרטיס ${esc(o.cardSuffix)}` : ''}</small>`);
    const p = ordProblem(o); if (p) bits.push(`<small class="muted">${esc(p)}</small>`);
    return bits.length ? '<br>' + bits.join(' ') : '';
  };
  $('ordBody').innerHTML = rows.map((o) => {
    const ph = toLocal(A.members.get(o.uid)?.phone);
    const when = `${fmtFull(dateOfTs(o.createdAt))} ${timeOfTs(o.createdAt)}`;
    return `<tr><td class="c-hide">${when}</td><td class="c-main"><b>${esc(o.memberName)}</b>${ph ? `<br><small class="muted only-wide-t" dir="ltr">${esc(ph)}</small>` : ''}<span class="mob">${esc(o.product?.name)} · ${esc(ordMethod(o))}</span><span class="mob">${fmtFull(dateOfTs(o.createdAt))}, בשעה ${timeOfTs(o.createdAt)}</span></td><td class="c-hide">${esc(o.product?.name)}</td>
    <td class="c-end">${money(o.sum)}</td><td class="c-hide">${esc(ordMethod(o))}</td><td class="c-end2">${label(o)}${note(o)}</td></tr>`;
  }).join('') || `<tr><td colspan="6" class="empty">${inMonth.length ? 'אין תשלומים שמתאימים לסינון' : `אין תשלומים ב${monthName(A.ordMonth)}`}</td></tr>`;
  labelRows($('ordBody'));
}

/** The month's paid sales as a CSV that Excel opens in Hebrew (for the accountant). */
function exportOrders() {
  const rows = ordersOfMonth().filter((o) => o.status === 'paid' && !o.test).sort((a, b) => (a.paidAt || a.createdAt) - (b.paidAt || b.createdAt));
  if (!rows.length) { toast(`אין מכירות ב${monthName(A.ordMonth)}`); return; }
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['תאריך', 'שעה', 'מתאמנת', 'טלפון', 'מוצר', 'סכום', 'אמצעי תשלום', 'אסמכתא']]
    .concat(rows.map((o) => { const t = o.paidAt || o.createdAt; return [fmtFull(dateOfTs(t)), timeOfTs(t), o.memberName, toLocal(A.members.get(o.uid)?.phone), o.product?.name, o.sum, ordMethod(o), o.asmachta || '']; }));
  const blob = new Blob(['\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `מכירות-${A.ordMonth}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** On phones the tables stack into cards; each cell shows its column name (from the table head). */
function labelRows(tbody) {
  const heads = [...tbody.closest('table').querySelectorAll('thead th')].map((th) => th.textContent.trim());
  tbody.querySelectorAll('tr').forEach((tr) => [...tr.children].forEach((td, i) => { if (heads[i] && !td.hasAttribute('colspan')) td.dataset.l = heads[i]; }));
}

/** The form is locked until the saved settings are in it. Otherwise, on a slow connection, ticking one box and
 *  saving wrote the still-empty fields over everything else (it happened: teachers, address, cancel hours). */
let settingsIn = false, settingsShown = {};
const readSettings = () => ({
  name: $('sName').value.trim() || 'לילינבלום 8 יוגה', address: $('sAddr').value.trim().slice(0, 120), cancelHours: Math.max(0, +$('sCancelH').value || 0),
  bookDays: Math.max(1, +$('sBookD').value || 14), trialCredits: Math.max(0, +$('sTrial').value || 0), loyaltyEvery: +$('sLoyal').value, debtAfter: +$('sDebtAfter').value, debtMax: +$('sDebtMax').value, onlinePayments: $('sOnline').checked,
  teachers: $('sTeach').value.split(',').map((x) => x.trim()).filter(Boolean), styles: parseStyles($('sStyles').value),
});
const lockSettings = (on) => $('setF').querySelectorAll('input, select, textarea, button').forEach((el) => { el.disabled = on; });
function renderSettings() {
  if (settingsIn && document.activeElement?.closest('#setF')) return;
  const s = A.settings;
  $('sName').value = s.name || ''; $('sAddr').value = s.address || ''; $('sCancelH').value = s.cancelHours; $('sBookD').value = s.bookDays; $('sTrial').value = s.trialCredits; $('sLoyal').value = s.loyaltyEvery; $('sDebtAfter').value = s.debtAfter; $('sDebtMax').value = s.debtMax;
  $('sOnline').checked = s.onlinePayments === true; $('sTeach').value = (s.teachers || []).join(', '); $('sStyles').value = (s.styles || []).join(', ');
  $('custLink').innerHTML = `דף ההרשמה ללקוחות: <bdi dir="ltr">${esc(location.origin)}/</bdi>`;
  settingsShown = readSettings(); settingsIn = true; lockSettings(false);
}
lockSettings(true);

/** The WhatsApp assistant's switch and notes. Locked until loaded, for the same reason as the settings form. */
/** Texts of the customer site. Shows the original where nothing was changed, and saves only what was. */
const TEXT_KEYS = Object.keys(DEFAULT_TEXTS);
let textsIn = false, textsShown = {};
const readTexts = () => Object.fromEntries(TEXT_KEYS.map((k) => [k, textToSave(k, $(`tx-${k}`).value)]));
const lockTexts = (on) => $('txtF').querySelectorAll('input, textarea, button').forEach((el) => { el.disabled = on; });
const showTexts = (t) => { for (const k of TEXT_KEYS) $(`tx-${k}`).value = t[k] || DEFAULT_TEXTS[k]; };
function renderTexts(t) {
  if (textsIn && (document.activeElement?.closest('#txtF') || Object.keys(changes(textsShown, readTexts())).length)) return; // being edited
  showTexts(t); textsShown = readTexts(); textsIn = true; lockTexts(false);
}
lockTexts(true);
$('txtF').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!textsIn) return;
  busy($('txtSave'), async () => {
    const now = readTexts(), upd = changes(textsShown, now);
    if (Object.keys(upd).length) await setDoc(doc(db, 'settings/texts'), upd, { merge: true });
    textsShown = now; showTexts(now);
    document.activeElement?.blur();
    toast('הטקסטים נשמרו');
  }, $('txtMsg')).catch(() => {});
});

let botIn = false, botShown = {};
const readBot = () => ({ on: $('botOn').checked, info: $('botInfo').value.trim(), alerts: $('botAlerts').value.split(',').map((x) => x.trim()).filter(Boolean).join(', ') });
const lockBot = (on) => ['botOn', 'botInfo', 'botAlerts', 'botSave'].forEach((id) => { $(id).disabled = on; });
function renderBot(b) {
  if (botIn && (document.activeElement?.closest('#botF') || Object.keys(changes(botShown, readBot())).length)) return; // being edited
  $('botOn').checked = b.on === true; $('botInfo').value = b.info || ''; $('botAlerts').value = b.alerts || '';
  botShown = readBot(); botIn = true; lockBot(false);
}
lockBot(true);
$('botF').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!botIn) return;
  busy($('botSave'), async () => {
    const now = readBot(), upd = changes(botShown, now);
    const bad = now.alerts.split(', ').find((p) => p && !/^(05\d{8}|\+\d{9,15})$/.test(p.replace(/[ -]/g, '')));
    if (bad) throw new Error(`המספר ${bad} לא נראה תקין`);
    if (Object.keys(upd).length) await setDoc(doc(db, 'bot/config'), upd, { merge: true });
    botShown = now;
    document.activeElement?.blur();
    toast('נשמר');
  }, $('botMsg')).catch(() => {});
});
/** The automatic WhatsApp messages, each with a switch: settings/messages {template: false}. Missing = on. The default for everyone:
 *  a customer can choose for herself in the personal area (members.notifs, openNotifs in customer.js). sendNotification obeys both.
 *  A new template must be added here, there and in firestore.rules. */
const NOTIFS = [
  ['ללקוחות', [
    ['welcome', 'ברוכה הבאה', 'אחרי ההרשמה הראשונה לאתר'],
    ['class_booked', 'אישור הרשמה לשיעור', 'מיד אחרי שנרשמה, או שרשמתם אותה'],
    ['class_reminder', 'תזכורת לשיעור', 'בזמנים שבוחרים כאן'],
    ['booking_cancelled', 'אישור ביטול הרשמה', 'אחרי שההרשמה לשיעור בוטלה'],
    ['waitlist_joined', 'כניסה לרשימת המתנה', 'כשהשיעור מלא והיא נכנסה לרשימה'],
    ['waitlist_promoted', 'התפנה מקום', 'כשנרשמה אוטומטית מרשימת ההמתנה', 'כשזה כבוי, היא תדע שנרשמה רק אם תבדוק באתר.'],
    ['class_called_off', 'השיעור בוטל', 'כשהסטודיו מבטל שיעור, לכל מי שרשומה', 'כשזה כבוי, צריך לעדכן את הרשומות בעצמכם.'],
    ['class_time_changed', 'השעה השתנתה', 'כשמשנים שעה של שיעור, לכל מי שרשומה', 'כשזה כבוי, צריך לעדכן את הרשומות בעצמכם.'],
    ['free_class', 'שיעור חינם', 'כשמגיעים לסוף הבר, עד רבע שעה אחרי סוף השיעור'],
    ['purchase_received', 'אישור רכישה', 'אחרי תשלום באתר או מכירה בסטודיו'],
  ]],
  ['לשירה', [['customer_waiting', 'לקוחה מחכה לתשובה', 'כשהעוזרת לא יודעת לענות. נשלחת למספר שבהגדרות', 'כשזה כבוי, מי שמחכה לתשובה מופיעה רק בהגדרות, תחת "העוזרת בוואטסאפ".']]],
];
$('notifList').innerHTML = NOTIFS.map(([who, list]) => `<h3>${who}</h3><ul class="notifs">${list.map(([key, name, when, off]) => {
  const textOf = (k) => { const t = TEMPLATES.find((x) => x.name === k); return esc(t.text.replace(/\{\{(\d)\}\}/g, (_, i) => t.example[i - 1])); };
  const male = (k) => (TEMPLATES.some((x) => x.name === `${k}_m`) ? `<small>למי שפונים אליו בלשון זכר:</small><p>${textOf(`${k}_m`)}</p>` : '');
  return `<li><label><span><b>${name}</b><small>${when}</small>${AT_META.includes(key) ? '<small class="wait">מחכה לאישור של וואטסאפ, ועוד לא נשלחת</small>' : ''}${off ? `<small class="off">${off}</small>` : ''}</span><input type="checkbox" role="switch" data-notif="${key}" disabled></label>${key === 'class_reminder' ? '<div id="remTimes"></div>' : ''}
    <details><summary>הטקסט של ההודעה</summary><p>${textOf(key)}</p>${male(key)}${key === 'class_reminder' ? `<small>וכשהתזכורת לא יוצאת יום לפני השיעור:</small><p>${textOf('class_reminder_soon')}</p>${male('class_reminder_soon')}` : ''}</details></li>`;
}).join('')}</ul>`).join('');
function renderNotifs(on) {
  $('notifList').querySelectorAll('[data-notif]').forEach((el) => { if (!el.dataset.saving) { el.checked = on[el.dataset.notif] !== false; el.disabled = false; } });
  reminders.show(on.reminders);
}
const reminders = reminderPicker($('remTimes'), {
  save: async (list) => { await setDoc(doc(db, 'settings/messages'), { reminders: list }, { merge: true }); toast('זמני התזכורת נשמרו'); },
  fail: (msg) => { $('notifMsg').textContent = msg; },
});
async function saveNotif(el) {
  const on = el.checked, name = el.closest('label').querySelector('b').textContent;
  el.dataset.saving = '1'; el.disabled = true; $('notifMsg').textContent = '';
  try { await setDoc(doc(db, 'settings/messages'), { [el.dataset.notif]: on }, { merge: true }); toast(`"${name}" ${on ? 'הופעלה' : 'כובתה'}`); }
  catch (e) { el.checked = !on; $('notifMsg').textContent = `לא נשמר: ${e.message}`; }
  delete el.dataset.saving; el.disabled = false;
}

/** Questions the assistant passed on. A chat leaves the list when Shira answers in the app, or with the button. */
function renderBotWait(list) {
  list.sort((a, b) => (b.needsReplyAt || 0) - (a.needsReplyAt || 0));
  $('botWait').innerHTML = list.length ? `<h3>מחכות לתשובה משירה</h3><ul class="admins-list">${list.map((c) => {
    const m = [...A.members.values()].find((x) => x.phone === c.id);
    return `<li><span><b>${esc(m?.name || '')}</b> <a href="https://wa.me/${esc(c.id.replace('+', ''))}" target="_blank" rel="noopener"><bdi dir="ltr">${esc(toLocal(c.id))}</bdi></a><br><span class="muted">${esc(c.needsReplyText || 'הגיעה הודעה ולא נענתה')}</span></span><button type="button" data-botdone="${esc(c.id)}">טופל</button></li>`;
  }).join('')}</ul>` : '';
}

/* ------------------------------------------------------- session dialog -- */
function openSession(date, classId) {
  const c = A.classes.get(classId);
  if (!c) return;
  A.dlg = { date, classId, sid: `${date}_${classId}` };
  A.dlgBookings = []; A.dlgOv = new Map(); A.dlgAdd = new Map();
  const o = occ(date, c), once = !!c.date;
  openDialog(c.name, `יום ${DAYS[dow(date)]} ${fmt(date)} · ${rng(c.time, endT(c.time, c.dur))} · ${esc(o.teacher)}`, `
    <div id="dTop"></div>
    <div class="add"><select id="addSel" aria-label="בחירת מתאמנת"></select><button class="pri" id="addBtn">רישום</button></div>
    <label class="chk"><input type="checkbox" id="addFree">בלי לחייב כניסה (אורחת, פיצוי)</label>
    <p class="msg" id="dMsg"></p>
    <div id="dLists"></div>
    <details><summary style="cursor:pointer;font-weight:700;min-height:32px">עריכה וביטול</summary>
      <div class="db" style="padding:12px 0 0">
        ${once ? `<div class="acts"><button class="danger" id="sCancel">ביטול השיעור</button></div>
        <p class="msg" id="sMsg"></p>
        <h3>פרטי השיעור (חד פעמי)</h3>` : `<h3>רק בתאריך הזה</h3>
        <div class="grid2"><label>מקומות<input id="sCap" type="number" min="1" max="60" value="${esc(o.cap)}"></label><label>מורה<select id="sTeacher">${teacherOpts(o.teacher)}</select></label></div>
        <div class="acts"><button id="sSave">שמירה לתאריך הזה</button><button class="danger" id="sCancel">ביטול השיעור בתאריך הזה</button></div>
        <p class="msg" id="sMsg"></p>
        <h3>השיעור הקבוע (כל השבועות)</h3>`}
        <label>שם<input id="cName" value="${esc(c.name)}"></label>
        <div class="grid2"><label>שעה${timeSelect('cTime', c.time)}</label><label>משך (דקות)<input id="cDur" type="number" min="15" max="240" step="5" value="${esc(c.dur)}"></label>
        <label>מקומות<input id="cCap" type="number" min="1" max="60" value="${esc(c.cap)}"></label><label>מורה<select id="cTeacher">${teacherOpts(c.teacher)}</select></label></div>
        ${descFields('c', c)}
        <div class="acts">${once ? '<button class="pri" id="cSave">שמירה</button>' : '<button class="pri" id="cSave">שמירת השיעור הקבוע</button><button class="danger" id="cRemove">הסרה ממערכת השעות</button>'}</div>
        <p class="msg" id="eMsg"></p>
      </div>
    </details>`, () => { dlgUnsub?.(); dlgUnsub = null; A.dlg = null; });
  dlgUnsub = onSnapshot(query(collection(db, 'bookings'), where('sessionId', '==', A.dlg.sid)), (q) => {
    A.dlgBookings = q.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderSessionLists();
  });
  renderSessionLists();
}

function renderSessionLists() {
  if (!A.dlg || !$('dTop')) return;
  const { date, classId } = A.dlg, c = A.classes.get(classId);
  if (!c) return;
  const o = occ(date, c);
  const byTime = (a, b) => a.createdAt - b.createdAt;
  // A cancel shows at once; the live list can lag behind the server for a few seconds.
  const now = Date.now(), all = A.dlgBookings.map((b) => (A.dlgOv?.get(b.id) > now ? { ...b, status: 'cancelled' } : b));
  for (const [id, a] of A.dlgAdd || []) if (a.until > now && !all.some((b) => b.id === id && b.status !== 'cancelled')) all.push(a.b);
  const booked = all.filter((b) => b.status === 'booked').sort(byTime);
  const wait = all.filter((b) => b.status === 'wait').sort(byTime);
  const att = booked.filter((b) => b.attended).length;
  $('dTop').innerHTML = o.cancelled ? '<p class="banner">השיעור בתאריך הזה בוטל, והכניסות הוחזרו.</p>'
    : `<div class="occ" style="font-size:15px"><span>${booked.length} רשומות מתוך ${o.cap}</span><span>${att} הגיעו</span></div><div class="meter${booked.length >= o.cap ? ' full' : ''}" style="margin-top:6px"><i style="width:${Math.min(100, (booked.length / o.cap) * 100)}%"></i></div>`;
  const taken = new Set([...booked, ...wait].map((b) => b.uid));
  const sel = $('addSel'), keep = sel.value;
  sel.innerHTML = '<option value="">בחירת מתאמנת…</option>' + [...A.members.values()].filter((m) => !taken.has(m.id) && m.name)
    .sort((a, b) => a.name.localeCompare(b.name, 'he')).map((m) => `<option value="${esc(m.id)}">${esc(m.name)} · ${esc(balText(m))}</option>`).join('');
  sel.value = keep;
  $('addBtn').textContent = booked.length >= o.cap ? 'לרשימת המתנה' : 'רישום';
  const refund = $('refund')?.checked !== false; // keep her choice when the list refreshes
  const paid = (b) => b.paidWith === 'monthly' ? 'מנוי' : b.paidWith === 'free' ? 'ללא חיוב' : b.debt ? 'נרשמה בחוב' : 'כרטיסייה';
  $('dLists').innerHTML = `<h3>רשומות</h3><ul class="list" style="margin-top:8px">${booked.map((b) => `<li><span class="nm">${esc(b.memberName)}<br><small>${paid(b)}${b.bookedBy === 'admin' ? ' · נרשמה בסטודיו' : b.bookedBy === 'assistant' ? ' · נרשמה בוואטסאפ' : ''}</small></span>
      <label class="chk"><input type="checkbox" data-att="${esc(b.id)}" ${b.attended ? 'checked' : ''}>הגיעה</label><button class="danger" data-acancel="${esc(b.id)}">ביטול</button></li>`).join('') || '<li class="empty">עוד אין רשומות</li>'}</ul>
    ${booked.some((b) => b.paidWith === 'credit') ? `<label class="chk" style="margin-top:8px"><input type="checkbox" id="refund" ${refund ? 'checked' : ''}>להחזיר כניסה כשמבטלים</label>` : ''}
    ${wait.length ? `<h3 style="margin-top:14px">רשימת המתנה</h3><ul class="list" style="margin-top:8px">${wait.map((b, i) => `<li><span class="nm">${i + 1}. ${esc(b.memberName)}</span><button class="danger" data-acancel="${esc(b.id)}">הסרה</button></li>`).join('')}</ul>` : ''}`;
}

/** Second click confirms: avoids stacking dialogs. */
function confirmClick(btn, text) {
  if (btn.dataset.armed) return true;
  const orig = btn.textContent;
  btn.dataset.armed = '1'; btn.textContent = text;
  setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = orig; } }, 4000);
  return false;
}

/* ---------------------------------------------------------------- forms -- */
// Forms save only what was changed in them. Saving every field wrote old values over whatever had changed
// meanwhile (a purchase, a booking, another admin), or over data that hadn't finished loading.
const changes = (was, now) => Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(was[k] ?? null)));
/** A number field; an emptied one is a mistake to report, not a 0 to save. */
function numOf(id, label, min = 0) {
  const v = $(id).value.trim();
  if (v === '' || !Number.isFinite(+v)) throw new Error(`חסר מספר ב"${label}"`);
  return Math.max(min, Math.round(+v));
}
// Descriptive fields shown on the customer site (style colour, level line, details text).
/** The styles in the settings, and the one this class already has even if it was taken off the list. */
const styleOpts = (cur) => [['', 'לפי שם השיעור'], ...[...new Set([...(A.settings.styles || []), cur])].filter((x) => x && x !== 'other').map((x) => [x, x]), ['other', 'אחר']]
  .map(([v, l]) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(l)}</option>`).join('');
const descFields = (p, c = {}) => `<div class="grid2"><label>סגנון<select id="${p}Style">${styleOpts(chosenStyle(c))}</select></label>
  <label>רמה<input id="${p}Level" value="${esc(c.level || '')}" placeholder="למשל לכל הרמות"></label></div>
  <label>תיאור (מופיע בפרטי השיעור)<textarea id="${p}Desc" rows="3" maxlength="400" placeholder="כמה מילים על השיעור">${esc(c.desc || '')}</textarea></label>`;
const readDesc = (p) => ({ style: $(p + 'Style').value, level: $(p + 'Level').value.trim().slice(0, 40), desc: $(p + 'Desc').value.trim().slice(0, 400) });

/** A date as day / month / year lists, left to right whatever the browser's language (the native date field
 *  flips its order in RTL pages). Empty = no date. Read with readDate(id). */
function dateSelect(id, value = '') {
  const [y, m, d] = value ? value.split('-').map(Number) : [];
  const thisY = +today().slice(0, 4), years = [];
  for (let i = Math.min(thisY - 1, y || thisY); i <= Math.max(thisY + 3, y || thisY); i++) years.push(i);
  const opts = (list, cur, label) => `<option value="">${label}</option>` + list.map((v) => `<option value="${v}"${v === cur ? ' selected' : ''}>${String(v).padStart(label === 'שנה' ? 4 : 2, '0')}</option>`).join('');
  const n = (k) => Array.from({ length: k }, (_, i) => i + 1);
  return `<span class="date-sel" dir="ltr" id="${id}"><select id="${id}D" aria-label="יום">${opts(n(31), d, 'יום')}</select><select id="${id}M" aria-label="חודש">${opts(n(12), m, 'חודש')}</select><select id="${id}Y" aria-label="שנה">${opts(years, y, 'שנה')}</select></span>`;
}
/** 'YYYY-MM-DD', '' when all three are empty; throws when the date is partial or doesn't exist (31.02). */
function readDate(id, label) {
  const d = +$(id + 'D').value, m = +$(id + 'M').value, y = +$(id + 'Y').value;
  if (!d && !m && !y) return '';
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (!d || !m || !y || t.getUTCDate() !== d || t.getUTCMonth() !== m - 1) throw new Error(`התאריך ב"${label}" לא תקין`);
  return iso;
}

/** Start time as a half-hour list (06:00–22:30). The browser's time field typed minutes into the hour in RTL
 * (11:00 was saved as 00:11). An existing off-grid time stays in the list so nothing changes silently. */
function timeSelect(id, value) {
  const times = [];
  for (let m = 6 * 60; m <= 22 * 60 + 30; m += 30) times.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  if (value && !times.includes(value)) times.push(value), times.sort();
  return `<select id="${id}" dir="ltr">${times.map((t) => `<option${t === value ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
}

function classForm() {
  const days = DAYS.map((d, i) => `<option value="${i}">${d}</option>`).join('');
  const dates = Array.from({ length: 120 }, (_, i) => addDays(today(), i)).map((d) => `<option value="${d}">יום ${DAYS[dow(d)]} ${fmt(d)}</option>`).join('');
  openDialog('שיעור חדש', '', `<form id="ncF" class="db" style="padding:0" novalidate>
    <label>שם השיעור<input id="nName" required placeholder="למשל ויניאסה ערב"></label>
    <div class="seg" role="radiogroup" aria-label="סוג השיעור"><label><input type="radio" name="nKind" value="weekly" checked>שבועי קבוע</label><label><input type="radio" name="nKind" value="once">חד פעמי</label></div>
    <div class="grid2"><label id="nDayL">יום<select id="nDay">${days}</select></label><label id="nDateL" hidden>תאריך<select id="nDate">${dates}</select></label><label>שעה${timeSelect('nTime', '18:00')}</label>
    <label>משך (דקות)<input id="nDur" type="number" min="15" max="240" step="5" value="60"></label><label>מקומות<input id="nCap" type="number" min="1" max="60" value="14"></label>
    <label>מורה<select id="nTeacher">${teacherOpts('')}</select></label></div>
    ${descFields('n')}
    <button class="pri" id="nOk" type="submit">הוספה למערכת השעות</button><p class="msg" id="nMsg"></p></form>`);
  for (const r of document.querySelectorAll('input[name=nKind]')) r.addEventListener('change', () => {
    const once = document.querySelector('input[name=nKind]:checked').value === 'once';
    $('nDayL').hidden = once; $('nDateL').hidden = !once;
    $('nOk').textContent = once ? 'הוספת השיעור' : 'הוספה למערכת השעות';
  });
  $('ncF').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('nOk'), async () => {
      const once = document.querySelector('input[name=nKind]:checked').value === 'once';
      const c = { name: $('nName').value.trim(), day: once ? dow($('nDate').value) : +$('nDay').value, ...(once ? { date: $('nDate').value } : {}), time: $('nTime').value, dur: +$('nDur').value || 60, cap: +$('nCap').value || 14, teacher: $('nTeacher').value, ...readDesc('n'), active: true };
      if (!c.name) throw new Error('צריך שם לשיעור');
      if (!/^\d{2}:\d{2}$/.test(c.time)) throw new Error('שעה לא תקינה');
      if (once && studioEpoch(c.date, c.time) <= Date.now()) throw new Error('השעה הזו כבר עברה');
      await addDoc(collection(db, 'classes'), c);
      if (once) { // show the week it's in
        const t = today(), ws0 = addDays(t, dow(t) === 6 ? 1 : -dow(t));
        A.wk = Math.floor((Date.parse(c.date) - Date.parse(ws0)) / (7 * 864e5)); watchWeek(); renderAll();
      }
      closeDialog(); toast(once ? `${c.name} נוסף ליום ${DAYS[c.day]} ${fmt(c.date)}` : `${c.name} נוסף ליום ${DAYS[c.day]}`);
    }, $('nMsg')).catch(() => {});
  });
}

function memberForm() {
  openDialog('מתאמנת חדשה', 'היא תוכל להיכנס לאתר עם המספר הזה', `<form id="nmF" class="db" style="padding:0" novalidate>
    <label>שם מלא<input id="mName" required></label><div style="display:grid;gap:4px">${phoneField('mPhone', { label: 'נייד' })}</div>
    <button class="pri" id="mOk" type="submit">הוספה</button><p class="msg" id="mMsg"></p></form>`);
  bindPhone('mPhone');
  $('nmF').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('mOk'), async () => {
      const phone = readPhone('mPhone');
      if (!phone) throw new Error('המספר לא תקין. בדקי את הקידומת ואת המספר.');
      const r = await call('adminAddMember', { name: $('mName').value, phone });
      closeDialog(); toast(r.existed ? 'המתאמנת כבר קיימת במערכת' : 'המתאמנת נוספה');
    }, $('mMsg')).catch(() => {});
  });
}

/* ------------------------------------------------------------- admins -- */
function renderAdmins() {
  const me = auth.currentUser?.phoneNumber;
  const memberName = (p) => [...A.members.values()].find((m) => m.phone === p)?.name;
  const list = (A.admins || []).map((a) => ({ ...a, label: a.name || memberName(a.phone) || '' }))
    .sort((a, b) => (b.owner === true) - (a.owner === true) || (a.phone === me ? -1 : b.phone === me ? 1 : a.label.localeCompare(b.label, 'he')));
  $('adminsList').innerHTML = list.map((a) => `<li><span><b>${esc(a.label || 'ללא שם')}</b>${a.phone === me ? ' <small class="muted">(את)</small>' : ''}${a.owner === true ? '<span class="owner-tag">ראשית</span>' : ''}<small dir="ltr">${esc(toLocal(a.phone))}</small></span>
    ${a.owner === true || a.phone === me || list.length <= 1 ? '' : `<button type="button" class="ghost" data-rmadmin="${esc(a.phone)}">הסרה</button>`}</li>`).join('');
}

function addAdminForm() {
  openDialog('הוספת מנהלת', 'היא תוכל להיכנס לאתר הניהול עם מספר הנייד הזה.', `<form id="adF" class="db" style="padding:0" novalidate>
    <label>שם<input id="adName" required></label><div style="display:grid;gap:4px">${phoneField('adPhone', { label: 'נייד' })}</div>
    <button class="pri" id="adOk" type="submit">הוספה</button><p class="msg" id="adMsg"></p></form>`);
  bindPhone('adPhone');
  $('adF').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('adOk'), async () => {
      if (!$('adName').value.trim()) throw new Error('צריך שם');
      const phone = readPhone('adPhone');
      if (!phone) throw new Error('המספר לא תקין. בדקי את הקידומת ואת המספר.');
      const r = await call('adminSetAdmin', { name: $('adName').value, phone });
      closeDialog(); toast(r.existed ? 'המספר הזה כבר מנהלת' : 'המנהלת נוספה');
    }, $('adMsg')).catch(() => {});
  });
}

async function removeAdmin(btn) {
  const a = (A.admins || []).find((x) => x.phone === btn.dataset.rmadmin);
  if (!a || !confirm(`להסיר את ${a.name || toLocal(a.phone)} מהמנהלות? היא לא תוכל יותר להיכנס לאתר הניהול.`)) return;
  btn.disabled = true; btn.textContent = 'מסירה…';
  try { await call('adminRemoveAdmin', { phone: a.phone }); toast('הוסרה מהמנהלות'); }
  catch (e) { btn.disabled = false; btn.textContent = 'הסרה'; toast(e.message || 'ההסרה נכשלה'); }
}

function sellForm(uid) {
  const m = A.members.get(uid);
  const prods = A.products.filter((p) => p.active !== false);
  openDialog(`מכירה ל${m.name}`, `יתרה נוכחית: ${esc(balText(m))}`, `<form id="slF" class="db" style="padding:0" novalidate>
    <label>מוצר<select id="slProd">${prods.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${money(p.price)}</option>`).join('')}</select></label>
    <label>אמצעי תשלום<select id="slMethod"><option>מזומן</option><option>ביט</option><option>העברה בנקאית</option><option>אשראי בקופה</option></select></label>
    <button class="pri" id="slOk" type="submit">רישום המכירה</button><p class="msg" id="slMsg"></p>
    <p class="note">התשלום עצמו מתקבל בסטודיו. כאן רק נרשמת המכירה והכניסות נטענות.</p></form>`);
  $('slF').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('slOk'), async () => {
      await call('adminGrant', { uid, productId: $('slProd').value, method: $('slMethod').value });
      closeDialog(); toast('המכירה נרשמה והיתרה עודכנה');
    }, $('slMsg')).catch(() => {});
  });
}

function editForm(uid) {
  const m = A.members.get(uid), every = Math.min(99, Math.max(3, Math.round(+A.settings.loyaltyEvery) || 10)), punches = Math.max(0, m.punches || 0);
  const hist = A.orders.filter((o) => o.uid === uid && o.status === 'paid').slice(0, 5);
  openDialog(m.name, `<bdi dir="ltr">${esc(toLocal(m.phone))}</bdi>`, `<form id="edF" class="db" style="padding:0" novalidate>
    <label>שם<input id="eName" value="${esc(m.name)}"></label>
    <div class="grid2"><label>כניסות בכרטיסייה (מינוס = חוב)<input id="eCred" type="number" dir="ltr" style="text-align:right" min="-20" max="200" value="${esc(m.credits || 0)}"></label><label>כרטיסייה בתוקף עד${dateSelect('eExp', m.creditsExpire || '')}</label>
    <label>מנוי בתוקף עד${dateSelect('eUnl', m.unlimitedUntil || '')}</label><label>שיעורים שנספרו לשיעור חינם (מתוך ${every})<input id="ePunch" type="number" min="0" max="${every - 1}" value="${punches}"></label><label style="grid-column:1/-1">הערה<input id="eNote" value="${esc(m.note || '')}"></label></div>
    <button class="pri" id="eOk" type="submit">שמירה</button><p class="msg" id="eMsg2"></p>
    ${hist.length ? `<h3>רכישות אחרונות</h3><ul class="list">${hist.map((o) => `<li><span class="nm">${esc(o.product?.name)}<br><small>${fmtFull(dateOfTs(o.paidAt || o.createdAt))} · ${o.provider === 'manual' ? esc(o.method) : 'אונליין'}</small></span><b>${money(o.sum)}</b></li>`).join('')}</ul>` : ''}</form>`);
  $('edF').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('eOk'), async () => {
      const name = $('eName').value.trim();
      if (name.split(/\s+/).length < 2) throw new Error('צריך שם פרטי ושם משפחה');
      const was = { name: m.name, credits: m.credits || 0, creditsExpire: m.creditsExpire || null, unlimitedUntil: m.unlimitedUntil || null, punches, note: m.note || '' };
      const upd = changes(was, { name, credits: numOf('eCred', 'כניסות בכרטיסייה', -20), creditsExpire: readDate('eExp', 'כרטיסייה בתוקף עד') || null, unlimitedUntil: readDate('eUnl', 'מנוי בתוקף עד') || null, punches: numOf('ePunch', 'שיעורים שנספרו'), note: $('eNote').value.trim() });
      if (upd.punches >= every) throw new Error(`אפשר לכתוב עד ${every - 1} שיעורים. כדי לתת שיעור חינם, מוסיפים כניסה לכרטיסייה.`);
      const ref = doc(db, `members/${uid}`);
      // Balance and counted classes move by what was added or removed here, so what happened meanwhile stays counted.
      const moved = ['credits', 'punches'].filter((k) => k in upd);
      if (moved.length) {
        await runTransaction(db, async (tx) => {
          const cur = (await tx.get(ref)).data() || {};
          tx.update(ref, { ...upd, ...Object.fromEntries(moved.map((k) => [k, Math.max(Math.min(0, upd[k]), (cur[k] || 0) + upd[k] - was[k])])) });
        });
      } else if (Object.keys(upd).length) await updateDoc(ref, upd);
      closeDialog(); toast('הפרטים נשמרו');
    }, $('eMsg2')).catch(() => {});
  });
}

function productForm(id) {
  const p = id ? A.products.find((x) => x.id === id) : { name: '', price: 0, credits: 10, validDays: 120, type: 'card', active: true };
  openDialog(id ? 'עריכת מוצר' : 'מוצר חדש', '', `<form id="pdF" class="db" style="padding:0" novalidate>
    <label>שם<input id="pName" value="${esc(p.name)}" placeholder="למשל כרטיסיית 10"></label>
    <div class="grid2"><label>סוג<select id="pType"><option value="card" ${p.type !== 'monthly' ? 'selected' : ''}>כרטיסייה</option><option value="monthly" ${p.type === 'monthly' ? 'selected' : ''}>מנוי ללא הגבלה</option></select></label>
    <label>מחיר (₪)<input id="pPrice" type="number" min="0" step="1" value="${esc(p.price)}"></label>
    <label>כניסות<input id="pCred" type="number" min="0" max="200" value="${esc(p.credits)}"></label><label>תוקף (ימים)<input id="pDays" type="number" min="1" max="730" value="${esc(p.validDays)}"></label></div>
    <label class="chk"><input type="checkbox" id="pActive" ${p.active !== false ? 'checked' : ''}>מוצג לרכישה באתר</label>
    <button class="pri" id="pOk" type="submit">שמירה</button><p class="msg" id="pMsg"></p></form>`);
  $('pdF').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('pOk'), async () => {
      const type = $('pType').value;
      const d = { name: $('pName').value.trim(), type, price: Math.max(0, +$('pPrice').value || 0), credits: type === 'monthly' ? 0 : +$('pCred').value || 0, validDays: numOf('pDays', 'תוקף (ימים)', 1), active: $('pActive').checked };
      if (!d.name) throw new Error('צריך שם למוצר');
      if (type === 'card' && d.credits < 1) throw new Error('לכרטיסייה צריכה להיות לפחות כניסה אחת');
      if ($('pPrice').value.trim() === '') throw new Error('צריך מחיר למוצר');
      if (id) { const upd = changes({ ...p, active: p.active !== false }, d); if (Object.keys(upd).length) await updateDoc(doc(db, `products/${id}`), upd); }
      else await addDoc(collection(db, 'products'), { ...d, order: A.products.length + 1 });
      closeDialog(); toast('המוצר נשמר');
    }, $('pMsg')).catch(() => {});
  });
}

/* --------------------------------------------------------------- events -- */
$('setF').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!settingsIn) return;
  busy($('sSaveSet'), async () => {
    for (const [id, label] of [['sCancelH', 'ביטול עם החזר'], ['sBookD', 'הרשמה פתוחה'], ['sTrial', 'שיעורי ניסיון']]) numOf(id, label);
    const every = numOf('sLoyal', 'שיעור חינם');
    if (every < 3 || every > 99) throw new Error('שיעור חינם אפשר לתת אחרי 3 עד 99 שיעורים');
    $('sLoyal').value = every;
    const after = numOf('sDebtAfter', 'הרשמה בחוב: אחרי כמה שיעורים'), max = numOf('sDebtMax', 'הרשמה בחוב: עד כמה כניסות');
    if (after < 1 || after > 200) throw new Error('הרשמה בחוב אפשר להתיר אחרי 1 עד 200 שיעורים');
    if (max > 20) throw new Error('החוב יכול להיות עד 20 כניסות. 0 מבטל את האפשרות');
    $('sDebtAfter').value = after; $('sDebtMax').value = max;
    const now = readSettings(), upd = changes(settingsShown, now);
    if (Object.keys(upd).length) await setDoc(doc(db, 'settings/studio'), upd, { merge: true });
    settingsShown = now;
    document.activeElement?.blur();
    toast('ההגדרות נשמרו');
  }, $('setMsg')).catch(() => {});
});
$('q').addEventListener('input', renderMembers);
$('ordMonth').addEventListener('change', (e) => { A.ordMonth = e.target.value; renderOrders(); });

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset?.notif) { saveNotif(t); return; }
  if (reminders.onChange(t)) return;
  if (t.dataset?.att) updateDoc(doc(db, `bookings/${t.dataset.att}`), { attended: t.checked }).catch((err) => { toast(err.message); t.checked = !t.checked; });
});

document.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.id === 'logout' || t.id === 'logout2') { signOut(auth); return; }
  if (reminders.onClick(t)) return;
  if (t.id === 'addAdmin') { addAdminForm(); return; }
  if (t.dataset.rmadmin) { removeAdmin(t); return; }
  if (t.dataset.botdone) { busy(t, () => updateDoc(doc(db, `chats/${t.dataset.botdone}`), { needsReply: false }), $('botMsg')).catch(() => {}); return; }
  if (t.dataset.open) { const [date, cid] = t.dataset.open.split('|'); openSession(date, cid); return; }
  if (t.id === 'prev' || t.id === 'next' || t.id === 'thisWk') { A.wk = t.id === 'thisWk' ? 0 : A.wk + (t.id === 'next' ? 1 : -1); watchWeek(); renderAll(); return; }
  if (t.id === 'oAll' || t.id === 'oPaid' || t.id === 'oBad') {
    A.ordFilt = { oAll: 'all', oPaid: 'paid', oBad: 'bad' }[t.id];
    ['oAll', 'oPaid', 'oBad'].forEach((id) => $(id).setAttribute('aria-pressed', id === t.id));
    renderOrders(); return;
  }
  if (t.id === 'ordCsv') { exportOrders(); return; }
  if (t.id === 'goWarn' || t.id === 'fWarn' || t.id === 'fAll') {
    A.filt = t.id === 'fAll' ? 'all' : 'warn';
    $('fAll').setAttribute('aria-pressed', A.filt === 'all'); $('fWarn').setAttribute('aria-pressed', A.filt === 'warn');
    if (t.id === 'goWarn') location.hash = 'members';
    renderMembers(); return;
  }
  if (t.id === 'addCls') { classForm(); return; }
  if (t.id === 'addMem') { memberForm(); return; }
  if (t.id === 'addProd') { productForm(null); return; }
  if (t.dataset.sell) { sellForm(t.dataset.sell); return; }
  if (t.dataset.edit) { editForm(t.dataset.edit); return; }
  if (t.dataset.prod) { productForm(t.dataset.prod); return; }

  if (!A.dlg) return;
  const { date, classId, sid } = A.dlg;
  if (t.id === 'addBtn') {
    const uid = $('addSel').value;
    if (!uid) { $('dMsg').textContent = 'בחרי מתאמנת מהרשימה'; return; }
    busy(t, async () => {
      const r = await call('adminBook', { uid, classId, date, free: $('addFree').checked });
      const id = `${A.dlg.sid}_${uid}`, m = A.members.get(uid) || {};
      A.dlgOv.delete(id);
      A.dlgAdd.set(id, { until: Date.now() + 30e3, b: { id, uid, memberName: m.name || '', status: r.status, createdAt: Date.now(), bookedBy: 'admin', paidWith: $('addFree').checked ? 'free' : 'credit' } });
      renderSessionLists();
      toast(r.status === 'wait' ? 'נוספה לרשימת ההמתנה' : 'נרשמה לשיעור');
      $('addSel').value = '';
    }, $('dMsg')).catch(() => {});
    return;
  }
  if (t.dataset.acancel) {
    const orig = t.textContent;
    busy(t, async () => {
      t.innerHTML = '<span class="spin" aria-hidden="true"></span>מבטלת…';
      const r = await call('adminCancel', { bookingId: t.dataset.acancel, refund: $('refund')?.checked !== false });
      A.dlgOv?.set(t.dataset.acancel, Date.now() + 30e3); A.dlgAdd?.delete(t.dataset.acancel); renderSessionLists();
      toast(`ההרשמה בוטלה${r.refunded ? ' והכניסה הוחזרה' : ''}${r.promoted ? ` · ${r.promoted} עברה מההמתנה` : ''}`);
    }, $('dMsg')).catch(() => { if (t.isConnected) t.textContent = orig; });
    return;
  }
  if (t.id === 'sSave') {
    const label = t.innerHTML;
    busy(t, async () => {
      t.innerHTML = '<span class="spin" aria-hidden="true"></span>שומרת…';
      // Only what was changed: the shown value may be the weekly one if this date's own hadn't loaded.
      const v = $('sCap'), tch = $('sTeacher'), was = [...tch.options].find((x) => x.defaultSelected)?.value ?? '';
      const r = await call('adminEditSession', { classId, date, ...(v.value !== v.defaultValue ? { cap: +v.value } : {}), ...(tch.value !== was ? { teacher: tch.value } : {}) });
      closeDialog();
      toast(`נשמר לתאריך הזה: ${r.cap} מקומות${r.promoted.length ? ` · ${r.promoted.join(', ')} עברו מההמתנה` : ''}`);
    }, $('sMsg')).catch(() => { t.innerHTML = label; });
    return;
  }
  if (t.id === 'sCancel') {
    if (!confirmClick(t, 'לחצי שוב לאישור הביטול')) return;
    const label = A.classes.get(classId)?.date ? 'ביטול השיעור' : 'ביטול השיעור בתאריך הזה';
    busy(t, async () => {
      t.innerHTML = '<span class="spin" aria-hidden="true"></span>מבטלת…';
      const r = await call('adminCancelSession', { classId, date });
      // Show it as cancelled in the week at once; the live update can lag.
      const sid = `${date}_${classId}`;
      A.sessions.set(sid, { ...A.sessions.get(sid), cancelled: true, count: 0, waitCount: 0 });
      if (r.removed) A.classes.set(classId, { ...A.classes.get(classId), active: false });
      closeDialog(); renderAll();
      toast(r.removed ? 'השיעור בוטל והוסר ממערכת השעות' : `השיעור בוטל${r.refunded ? `, ${r.refunded} כניסות הוחזרו` : ''}`);
    }, $('sMsg')).catch(() => { if (t.isConnected) { delete t.dataset.armed; t.textContent = label; } });
    return;
  }
  if (t.id === 'cSave') {
    const label = t.innerHTML;
    busy(t, async () => {
      const d = { name: $('cName').value.trim(), time: $('cTime').value, dur: numOf('cDur', 'משך (דקות)', 15), cap: +$('cCap').value, teacher: $('cTeacher').value, ...readDesc('c') };
      if (!d.name || !/^\d{2}:\d{2}$/.test(d.time)) throw new Error('צריך שם ושעה תקינה');
      t.innerHTML = '<span class="spin" aria-hidden="true"></span>שומרת…';
      const r = await call('adminEditClass', { classId, data: d });
      closeDialog();
      toast([(A.classes.get(classId)?.date ? 'השיעור עודכן' : 'השיעור הקבוע עודכן') + (r.updated ? `, כולל ${r.updated} תאריכים קרובים שיש בהם הרשמות` : ''),
        r.kept ? `ב-${r.kept} תאריכים נשארו יותר מקומות כי כבר רשומות יותר` : '',
        r.promoted.length ? `${r.promoted.join(', ')} עברו מההמתנה` : ''].filter(Boolean).join(' · '));
    }, $('eMsg')).catch(() => { t.innerHTML = label; });
    return;
  }
  if (t.id === 'cRemove') {
    if (!confirmClick(t, 'לחצי שוב: גם ההרשמות יבוטלו')) return;
    busy(t, async () => {
      t.innerHTML = '<span class="spin" aria-hidden="true"></span>מסירה…';
      const r = await call('adminRemoveClass', { classId });
      // Gone from the week at once; the live update can lag.
      A.classes.set(classId, { ...A.classes.get(classId), active: false });
      closeDialog(); renderAll();
      const n = r.affected, back = r.refunded;
      toast(`השיעור הוסר ממערכת השעות${n ? `. ${n === 1 ? 'הרשמה אחת בוטלה' : `${n} הרשמות בוטלו`}${back ? `, ${back === 1 ? 'כניסה אחת הוחזרה' : `${back} כניסות הוחזרו`}` : ''}` : ''}`);
    }, $('eMsg')).catch(() => { if (t.isConnected) { delete t.dataset.armed; t.textContent = 'הסרה ממערכת השעות'; } });
  }
});
