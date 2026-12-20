import { onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, doc, getDoc, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db, call } from './fb.js';
import { mountLogin } from './login.js';
import { $, esc, DAYS, today, addDays, dow, fmt, money, studioEpoch, toast, openDialog, closeDialog, busy } from './util.js';

const S = { authReady: false, pending: null, showLogin: false, running: false, user: null, member: undefined, settings: { cancelHours: 4, bookDays: 14 }, classes: new Map(), sessions: new Map(), mine: new Map(), products: [], day: null };
let subs = [];
const stop = () => { subs.forEach((u) => u()); subs = []; };

/* ---------------------------------------------------------- public data -- */
onSnapshot(doc(db, 'settings/studio'), (s) => {
  if (s.exists()) S.settings = { ...S.settings, ...s.data() };
  $('studioName').textContent = S.settings.name || 'לילנבלום 8 יוגה';
  render();
});
onSnapshot(query(collection(db, 'classes'), where('active', '==', true)), (q) => {
  S.classes = new Map(q.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  render();
});
onSnapshot(query(collection(db, 'products'), where('active', '==', true)), (q) => {
  S.products = q.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  render();
});
let sessUnsub = null, sessFrom = null;
function watchSessions() {
  const from = today();
  if (from === sessFrom) return;
  sessFrom = from;
  sessUnsub?.();
  sessUnsub = onSnapshot(query(collection(db, 'sessions'), where('date', '>=', from), where('date', '<=', addDays(from, 21))), (q) => {
    S.sessions = new Map(q.docs.map((d) => [d.id, d.data()]));
    render();
  });
}
watchSessions();
setInterval(() => { watchSessions(); render(); }, 60_000); // roll over at midnight, grey out started classes

/* ------------------------------------------------------------------ auth -- */
onAuthStateChanged(auth, (user) => {
  stop();
  S.authReady = true; S.loadErr = false; S.user = user; S.member = undefined; S.mine = new Map();
  // Admins sign in here like everyone else and get a button to the admin site.
  $('toAdmin').hidden = true;
  if (user?.phoneNumber) getDoc(doc(db, `admins/${user.phoneNumber}`)).then((s) => { if (auth.currentUser?.uid === user.uid) $('toAdmin').hidden = !s.exists(); }).catch(() => {});
  if (user) S.showLogin = false;
  render();
  if (!user) return;
  subs.push(onSnapshot(doc(db, `members/${user.uid}`), (s) => { S.member = s.exists() ? s.data() : null; render(); }, (err) => { console.error(err); S.loadErr = true; render(); }));
  subs.push(onSnapshot(query(collection(db, 'bookings'), where('uid', '==', user.uid), where('date', '>=', addDays(today(), -1))), (q) => {
    S.mine = new Map(q.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
    render();
  }));
  handlePaymentReturn();
});

/* --------------------------------------------------------------- helpers -- */
function entitlement(m, date) {
  if (!m) return null;
  if (m.unlimitedUntil && m.unlimitedUntil >= date) return 'monthly';
  if ((m.credits || 0) > 0 && (!m.creditsExpire || m.creditsExpire >= date)) return 'credit';
  return null;
}
const sid = (date, c) => `${date}_${c.id}`;
function occurrence(date, c) {
  const s = S.sessions.get(sid(date, c));
  const b = S.user ? S.mine.get(`${sid(date, c)}_${S.user.uid}`) : null;
  return {
    cap: s?.cap ?? c.cap, count: s?.count ?? 0, wait: s?.waitCount ?? 0, cancelled: !!s?.cancelled,
    teacher: s?.teacher ?? c.teacher, startAt: s?.startAt ?? studioEpoch(date, c.time),
    booking: b && ['booked', 'wait'].includes(b.status) ? b : null,
  };
}
function bookableDays() {
  const t = today(), out = [];
  for (let i = 0; i <= (S.settings.bookDays || 14); i++) {
    const d = addDays(t, i);
    if ([...S.classes.values()].some((c) => c.day === dow(d))) out.push(d);
  }
  return out;
}

/* ---------------------------------------------------------------- render -- */
// Anyone can browse the timetable and prices. Signing in is asked for only when
// someone tries to book or buy; that action is remembered and finished afterwards.
function render() {
  const signedIn = !!S.user, ready = signedIn && S.member && S.member.name;
  $('mineSec').hidden = !ready;
  renderDays(); renderClasses(); renderShop(); renderPolicy();
  if (!S.authReady) $('meBox').innerHTML = '<p>טוען…</p>';
  else if (!signedIn) renderGuest();
  else if (S.loadErr) $('meBox').innerHTML = `<div class="hi"><span>לא הצלחנו לטעון את החשבון. בדקי את החיבור ונסי שוב.</span><button class="pri" id="reload">רענון</button></div><button class="link" id="logout">יציאה</button>`;
  else if (S.member === undefined) $('meBox').innerHTML = '<p>טוען…</p>';
  else if (!ready) renderProfile();
  else { renderMe(); renderMine(); runPending(); }
}

function renderGuest() {
  if (!S.showLogin) {
    if ($('guest')) return;
    $('meBox').innerHTML = `<div class="hi" id="guest"><span>כדי להירשם לשיעור נבקש להתחבר עם מספר נייד.</span><button class="pri" id="loginBtn">כניסה</button></div>`;
    return;
  }
  if ($('lgF')) return;
  const p = S.pending;
  const text = p?.classId ? `כדי להירשם ל${S.classes.get(p.classId)?.name || 'שיעור'} נשלח לך קוד חד-פעמי ב-SMS. בפעם הראשונה נבקש גם את שמך.`
    : p?.buy ? 'כדי לרכוש נשלח לך קוד חד-פעמי ב-SMS. בפעם הראשונה נבקש גם את שמך.'
    : 'נשלח לך קוד חד-פעמי ב-SMS. בפעם הראשונה נבקש גם את שמך.';
  mountLogin($('meBox'), { text });
  const back = document.createElement('button');
  back.type = 'button'; back.className = 'link'; back.id = 'loginCancel'; back.textContent = 'חזרה לצפייה בשיעורים';
  $('meBox').append(back);
}

/** Asks a guest to sign in, remembering what they were about to do. */
function needLogin(pending) {
  S.pending = pending; S.showLogin = true;
  $('meBox').innerHTML = '';
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  setTimeout(() => $('lgPhone')?.focus(), 300);
}

async function runPending() {
  const p = S.pending;
  if (!p || S.running) return;
  S.pending = null; S.showLogin = false; S.running = true;
  try {
    if (p.classId) {
      const c = S.classes.get(p.classId);
      const mine = S.mine.get(`${p.date}_${p.classId}_${S.user.uid}`);
      if (!c || (mine && ['booked', 'wait'].includes(mine.status))) return;
      S.day = p.date;
      const r = await call('book', { classId: c.id, date: p.date });
      toast(r.status === 'wait' ? `נכנסת לרשימת ההמתנה ל${c.name}. אם יתפנה מקום תירשמי אוטומטית ותקבלי SMS` : `נרשמת ל${c.name}, יום ${DAYS[c.day]} ב-${c.time}`);
    } else if (p.buy) {
      const r = await call('createCheckout', { productId: p.buy });
      location.href = r.url;
    }
  } catch (e) {
    toast(e.message);
    if (e.details?.needsPlan) $('shopH').scrollIntoView({ behavior: 'smooth' });
  } finally { S.running = false; render(); }
}

function renderProfile() {
  if ($('pfF')) return;
  $('meBox').innerHTML = `<form class="login" id="pfF" novalidate><h2>נעים להכיר</h2><p>כדי להירשם לשיעורים נצטרך את שמך המלא.</p>
    <div class="grid2"><label>שם מלא<input id="pfName" autocomplete="name" required></label><label>מייל (לא חובה, לקבלות)<input id="pfMail" type="email" autocomplete="email" dir="ltr"></label></div>
    <button class="pri" id="pfOk" type="submit">המשך</button><p class="msg" id="pfMsg"></p>
    <button class="link" type="button" id="logout">יציאה</button></form>`;
  $('pfF').addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('pfOk'), async () => {
      const r = await call('saveProfile', { name: $('pfName').value, email: $('pfMail').value });
      if (r.created && r.trialCredits) toast(`ברוכה הבאה! קיבלת ${r.trialCredits === 1 ? 'שיעור ניסיון' : r.trialCredits + ' שיעורי ניסיון'}`);
    }, $('pfMsg')).catch(() => {});
  });
}

function renderMe() {
  const m = S.member, t = today(), mon = m.unlimitedUntil && m.unlimitedUntil >= t;
  const credits = m.credits || 0, credExp = m.creditsExpire && m.creditsExpire < t;
  const upcoming = [...S.mine.values()].filter((b) => b.status === 'booked' && b.date >= t).length;
  const f1 = mon ? `<div><b>חודשי</b><span>מנוי עד ${fmt(m.unlimitedUntil)}</span></div>`
    : `<div class="${credits <= 1 || credExp ? 'low' : ''}"><b>${credExp ? 0 : credits}</b><span>כניסות נותרו</span></div>`;
  const f2 = mon ? `<div><b>${credits}</b><span>כניסות בכרטיסייה</span></div>`
    : `<div class="${credExp ? 'low' : ''}"><b>${fmt(m.creditsExpire)}</b><span>בתוקף עד</span></div>`;
  $('meBox').innerHTML = `<div class="hi"><b>שלום, ${esc(m.name.split(' ')[0])}</b><button class="ghost" id="logout">יציאה</button></div>
    <div class="figs">${f1}${f2}<div><b>${upcoming}</b><span>שיעורים קרובים</span></div></div>`;
}

function renderDays() {
  const days = bookableDays();
  if (!days.includes(S.day)) S.day = days[0] || null;
  $('days').innerHTML = days.map((d) => {
    const on = [...S.mine.values()].some((b) => b.date === d && b.status === 'booked');
    return `<button data-day="${d}" aria-pressed="${d === S.day}">${d === today() ? 'היום' : DAYS[dow(d)]}<small>${fmt(d)}</small>${on ? '<i>רשומה</i>' : ''}</button>`;
  }).join('');
}

function renderClasses() {
  if (!S.day) { $('clist').innerHTML = '<div class="empty">אין שיעורים פתוחים להרשמה כרגע</div>'; return; }
  const now = Date.now(), m = S.member, d = S.day;
  const list = [...S.classes.values()].filter((c) => c.day === dow(d)).sort((a, b) => a.time.localeCompare(b.time));
  $('clist').innerHTML = list.map((c) => {
    const o = occurrence(d, c), left = o.cap - o.count, started = o.startAt <= now, b = o.booking;
    let act, st = '', why = '';
    if (o.cancelled) { act = ''; st = '<span class="sp few">השיעור בוטל</span>'; }
    else if (started) act = '<button class="ghost" disabled>התחיל</button>';
    else if (b?.status === 'booked') { st = '<span class="st">✓ את רשומה</span>'; act = `<button class="danger" data-cancel="${esc(b.id)}">ביטול</button>`; }
    else if (b?.status === 'wait') { st = '<span class="st">ברשימת ההמתנה</span>'; act = `<button class="ghost" data-cancel="${esc(b.id)}">יציאה</button>`; }
    else if (!S.user) act = `<button class="${left > 0 ? 'pri' : ''}" data-book="${esc(c.id)}">${left > 0 ? 'הרשמה' : 'להמתנה'}</button>`;
    else if (m && !entitlement(m, d)) { why = S.settings.onlinePayments === true ? 'אין לך כניסות בתוקף לתאריך הזה. אפשר לרכוש כרטיסייה למטה.' : 'אין לך כניסות בתוקף לתאריך הזה. אפשר לרכוש כרטיסייה בסטודיו.'; act = '<button class="ghost" data-shop>מחירון</button>'; }
    else act = `<button class="${left > 0 ? 'pri' : ''}" data-book="${esc(c.id)}">${left > 0 ? 'הרשמה' : 'להמתנה'}</button>`;
    // Seat counts are not shown to customers; only a full class is marked.
    const sp = o.cancelled || started || left > 0 ? '' : `<span class="sp few">מלא · אפשר להיכנס לרשימת המתנה</span>`;
    return `<div class="cc${b?.status === 'booked' ? ' on' : ''}${o.cancelled ? ' off' : ''}"><div class="tm">${esc(c.time)}<small>${esc(c.dur)} דק׳</small></div>
      <div><div class="n">${esc(c.name)}</div><div class="who">${esc(o.teacher)}${c.room ? ' · ' + esc(c.room) : ''}</div>${st || sp}</div>
      <div class="act">${act}</div>${why ? `<p class="why">${esc(why)}</p>` : ''}</div>`;
  }).join('') || '<div class="empty">אין שיעורים ביום הזה</div>';
}

function renderMine() {
  const now = Date.now();
  const list = [...S.mine.values()].filter((b) => ['booked', 'wait'].includes(b.status))
    .map((b) => ({ ...b, at: S.sessions.get(b.sessionId)?.startAt ?? studioEpoch(b.date, b.time) }))
    .filter((b) => b.at > now).sort((a, b) => a.at - b.at);
  $('mine').innerHTML = list.map((b) => `<li><span><b>${esc(b.className)}</b><small>יום ${DAYS[dow(b.date)]} ${fmt(b.date)} · ${esc(b.time)}${b.status === 'wait' ? ' · ברשימת המתנה' : ''}</small></span>
    <span class="acts">${b.status === 'booked' ? `<a class="btnlink ghost" href="${esc(calLink(b))}" target="_blank" rel="noopener">ליומן</a>` : ''}<button class="${b.status === 'wait' ? 'ghost' : 'danger'}" data-cancel="${esc(b.id)}">${b.status === 'wait' ? 'יציאה' : 'ביטול'}</button></span></li>`).join('')
    || '<li class="empty" style="display:block">עוד לא נרשמת לשיעורים. בחרי יום ושיעור למעלה.</li>';
}

// Straight into the phone's own calendar, no extra choice to make: Android opens Google
// Calendar; iPhone and computers get a calendar file, which the system offers to add.
const isAndroid = /Android/i.test(navigator.userAgent);
function calLink(b) {
  const q = `d=${encodeURIComponent(b.date)}&c=${encodeURIComponent(b.classId)}`;
  if (!isAndroid) return `/api/ics?${q}`;
  const s = S.sessions.get(b.sessionId), c = S.classes.get(b.classId) || {};
  const start = s?.startAt ?? studioEpoch(b.date, b.time), end = start + (s?.dur || c.dur || 60) * 60e3;
  const g = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const p = new URLSearchParams({ action: 'TEMPLATE', text: `${b.className} · ${S.settings.name || ''}`, dates: `${g(start)}/${g(end)}`,
    details: `ביטול או שינוי: ${location.origin}`, ...(S.settings.address ? { location: S.settings.address } : {}) });
  return `https://calendar.google.com/calendar/render?${p}`;
}

function renderShop() {
  const online = S.settings.onlinePayments === true;
  $('payNote').textContent = online ? 'התשלום מתבצע בדף המאובטח של חברת הסליקה: אשראי, Apple Pay או Google Pay. פרטי האשראי לא נשמרים אצלנו.' : 'רכישה באתר תיפתח בקרוב. בינתיים אפשר לרכוש בסטודיו, והכניסות ייטענו לחשבון שלך.';
  $('shop').innerHTML = S.products.map((p) => {
    const detail = p.type === 'monthly' ? `ללא הגבלת שיעורים · ${p.validDays} יום` : `${p.credits} ${p.credits === 1 ? 'כניסה' : 'כניסות'} · בתוקף ${p.validDays} יום`;
    const per = p.type !== 'monthly' && p.credits > 1 ? `<small>${money(Math.round(p.price / p.credits))} לשיעור</small>` : '';
    return `<div class="prod"><b>${esc(p.name)}</b><span class="pr">${money(p.price)}</span><small>${esc(detail)}</small>${per}${online ? `<button class="pri" data-buy="${esc(p.id)}">לרכישה</button>` : ''}</div>`;
  }).join('') || '<div class="empty">אין כרגע מוצרים לרכישה באתר. אפשר לרכוש בסטודיו.</div>';
}

function renderPolicy() {
  const h = S.settings.cancelHours;
  $('policy').innerHTML = `<b>מדיניות ביטולים</b>ביטול עד ${esc(h)} שעות לפני תחילת השיעור מחזיר את הכניסה לכרטיסייה. ביטול מאוחר יותר נחשב ככניסה. כשמתפנה מקום, הראשונה ברשימת ההמתנה נרשמת אוטומטית ומקבלת SMS. מי שנכנסה מרשימת ההמתנה פחות מ-${esc(h)} שעות לפני השיעור יכולה לבטל בלי לאבד כניסה.`;
}

/* --------------------------------------------------------------- actions -- */
document.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.id === 'logout') { S.pending = null; S.showLogin = false; signOut(auth); return; }
  if (t.id === 'loginBtn') { needLogin(null); return; }
  if (t.id === 'reload') { location.reload(); return; }
  if (t.id === 'loginCancel') { S.pending = null; S.showLogin = false; $('meBox').innerHTML = ''; render(); return; }
  if (t.dataset.day) { S.day = t.dataset.day; render(); return; }
  if (t.dataset.shop !== undefined) { $('shopH').scrollIntoView({ behavior: 'smooth' }); return; }
  if (t.dataset.book && !(S.member && S.member.name)) { needLogin({ classId: t.dataset.book, date: S.day }); return; }
  if (t.dataset.buy && !(S.member && S.member.name)) { needLogin({ buy: t.dataset.buy }); return; }
  if (t.dataset.book) {
    const c = S.classes.get(t.dataset.book);
    busy(t, async () => {
      const r = await call('book', { classId: c.id, date: S.day });
      toast(r.status === 'wait' ? `נכנסת לרשימת ההמתנה ל${c.name}. אם יתפנה מקום תירשמי אוטומטית ותקבלי SMS` : `נרשמת ל${c.name}, יום ${DAYS[c.day]} ב-${c.time}`);
    }).catch((err) => { if (err.details?.needsPlan) $('shopH').scrollIntoView({ behavior: 'smooth' }); });
    return;
  }
  if (t.dataset.cancel) { doCancel(t, t.dataset.cancel); return; }
  if (t.id === 'lateOk') { const id = t.dataset.id; closeDialog(); doCancel(null, id, true); return; }
  if (t.dataset.buy) {
    busy(t, async () => {
      t.textContent = 'מעבירה לתשלום…';
      const r = await call('createCheckout', { productId: t.dataset.buy });
      location.href = r.url;
    }).catch(() => { t.textContent = 'לרכישה'; });
  }
});

function doCancel(btn, bookingId, acceptLate = false) {
  const b = S.mine.get(bookingId);
  busy(btn, async () => {
    try {
      const r = await call('cancel', { bookingId, acceptLate });
      toast(b?.status === 'wait' ? 'יצאת מרשימת ההמתנה' : `ההרשמה ל${b?.className || 'שיעור'} בוטלה${r.refunded ? ' והכניסה הוחזרה' : r.late ? ' (ללא החזר כניסה)' : ''}`);
    } catch (e) {
      if (!e.details?.late) throw e;
      openDialog('ביטול מאוחר', esc(b?.className || ''), `<p>השיעור מתחיל בעוד פחות מ-${esc(e.details.cancelHours)} שעות, ולכן הכניסה לא תוחזר לכרטיסייה. לבטל בכל זאת?</p>
        <div class="acts"><button class="danger" id="lateOk" data-id="${esc(bookingId)}">לבטל בכל זאת</button><button class="ghost" data-close>להישאר רשומה</button></div>`);
    }
  }).catch(() => {});
}

/* ------------------------------------------------------ payment return -- */
function handlePaymentReturn() {
  const q = new URLSearchParams(location.search);
  const paid = q.get('paid'), cancelled = q.get('cancelled');
  if (cancelled) { toast('התשלום בוטל, לא חויבת'); history.replaceState(null, '', location.pathname); return; }
  if (!paid || !/^[\w-]{1,60}$/.test(paid)) return;
  const banner = $('payBanner');
  banner.hidden = false;
  banner.textContent = 'מאשרות את התשלום מול חברת הסליקה…';
  const timer = setTimeout(() => { banner.textContent = 'האישור מתעכב. אם חויבת, הכניסות יתווספו תוך כמה דקות. אפשר לפנות לסטודיו.'; }, 30_000);
  const unsub = onSnapshot(doc(db, `orders/${paid}`), (s) => {
    const o = s.data();
    if (o?.status === 'paid') {
      clearTimeout(timer); unsub(); banner.hidden = true;
      history.replaceState(null, '', location.pathname);
      toast(o.product?.type === 'monthly' ? `התשלום התקבל! ${o.product.name} פעיל` : `התשלום התקבל! נוספו לך ${o.product?.credits} כניסות`);
    }
  }, () => { clearTimeout(timer); banner.hidden = true; });
  subs.push(() => { clearTimeout(timer); unsub(); });
}
