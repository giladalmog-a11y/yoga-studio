import { onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, doc, getDocFromServer, getDocsFromServer, disableNetwork, enableNetwork, onSnapshot, query, where, updateDoc } from 'firebase/firestore';
import { auth, db, call } from './fb.js';
import { mountLogin } from './login.js';
import { g, gender, setGender } from './gender.js';
import { $, esc, DAYS, today, addDays, dow, fmt, money, studioEpoch, toast, busy } from './util.js';
import { icon } from './icons.js';
import { AT_META, reminderPicker } from './reminders.js';
import { openWallet, warmUpWallet } from './grow.js';
import { steadyCard, steadyFrom } from './steady.js';
import { styleFor } from './style.js';
import { DEFAULT_TEXTS, policyText, fillText } from './texts.js';
import { countryName, countryOptions, homeNumber } from './phone.js';

const S = {
  authReady: false, user: null, member: undefined, loadErr: false, isAdmin: false,
  settings: { cancelHours: 4, bookDays: 14, trialCredits: 1, loyaltyEvery: 10 }, classes: new Map(), sessions: new Map(), mine: new Map(), products: [],
  texts: {}, day: null, fStyle: 'all', fTeacher: 'all', loaded: false, loadFailed: false,
  pending: null, running: false, paying: null, modal: null, profileDismissed: false,
  overrides: new Map(), // bookingId -> { status, doc, until }: what she just did, until the server agrees
  inflight: new Set(), // booking ids / classId|date with a request on its way: their button shows "רגע…"
};
let subs = [];
const stop = () => { subs.forEach((u) => u()); subs = []; };

/* --------------------------------------------------------------- styles -- */
const styleOf = (c) => styleFor(c, S.settings.styles);
const levelOf = (c) => c.level || styleOf(c).level;
const descOf = (c) => c.desc || styleOf(c).desc;

/* ------------------------------------------------------------- formatting -- */
const SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const utc = (d) => new Date(d + 'T12:00:00Z');
const dayMonth = (d) => new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(utc(d));
const monthName = (d) => new Intl.DateTimeFormat('he-IL', { month: 'long', timeZone: 'UTC' }).format(utc(d));
const endOf = (time, dur) => { const [h, m] = time.split(':').map(Number), t = h * 60 + m + (+dur || 60); return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
const period = (time) => { const h = +time.slice(0, 2); return h < 12 ? 'בוקר' : h < 17 ? 'צהריים' : 'ערב'; };
const weekStart = (d) => addDays(d, -dow(d));
const firstName = (n = '') => n.split(' ')[0];

function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    const svg = icon(el.dataset.icon, +el.dataset.size || 16);
    if (el.className || el.id || el.style.cssText) el.innerHTML = svg; else el.outerHTML = svg;
  });
}
hydrateIcons();
$('year').textContent = today().slice(0, 4);

/* ---------------------------------------------------------- public data -- */
onSnapshot(doc(db, 'settings/studio'), (s) => applySettings(s));
onSnapshot(doc(db, 'settings/texts'), (s) => { S.texts = s.data() || {}; render(); }, () => {});
onSnapshot(doc(db, 'settings/messages'), (s) => { S.messages = s.data() || {}; render(); showNotifs(); }, () => {});
function applySettings(s) {
  if (s.exists()) S.settings = { ...S.settings, ...s.data() };
  const name = S.settings.name || 'לילינבלום 8 יוגה', main = name.replace(/\s*יוגה\s*$/, '') || name;
  $('brandMain').textContent = main; $('footMain').textContent = main; $('footName').textContent = name;
  render();
}
const classesQuery = query(collection(db, 'classes'), where('active', '==', true));
if (!(import.meta.env.DEV && localStorage.__stallTest)) onSnapshot(classesQuery, (q) => {
  S.classes = new Map(q.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  if (!S.loaded) S.day = null; // pick the first day with classes now that we know them
  S.loaded = true;
  render();
});

/* The live listeners sometimes never deliver their first snapshot, and the schedule then said
 * "אין שיעורים ביום הזה". Until the classes arrive it says "טוען…"; after 6s without them the page
 * reconnects and reads classes, dates, prices and settings directly. Same as the admin site. */
function loadWatchdog(tries = 0) {
  setTimeout(async () => {
    if (S.loaded) return;
    try {
      await disableNetwork(db); await enableNetwork(db);
      const from = today();
      const [cl, se, pr, st] = await Promise.all([getDocsFromServer(classesQuery),
        getDocsFromServer(query(collection(db, 'sessions'), where('date', '>=', from), where('date', '<=', addDays(from, 28)))),
        getDocsFromServer(query(collection(db, 'products'), where('active', '==', true))), getDocFromServer(doc(db, 'settings/studio'))]);
      if (S.loaded) return;
      S.classes = new Map(cl.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
      S.sessions = new Map(se.docs.map((d) => [d.id, d.data()]));
      S.products = pr.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
      S.loaded = true; S.day = null;
      applySettings(st);
    } catch (e) {
      console.error(e);
      if (tries < 2) loadWatchdog(tries + 1);
      else { S.loadFailed = true; render(); }
    }
  }, tries ? 3000 : 6000);
}
loadWatchdog();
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
  sessUnsub = onSnapshot(query(collection(db, 'sessions'), where('date', '>=', from), where('date', '<=', addDays(from, 28))), (q) => {
    S.sessions = new Map(q.docs.map((d) => [d.id, d.data()]));
    render();
  });
}
watchSessions();
setInterval(() => { watchSessions(); render(); }, 60_000);

// Back to the tab: catch up from the server, and pick up a new version of the site if one
// was published while the page sat open (an old page keeps running its old code otherwise).
const myScript = document.querySelector('script[type=module][src*="/assets/"]')?.getAttribute('src');
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible') return;
  refreshMine({ member: true });
  if (!myScript || S.modal || S.inflight.size || S.pending) return;
  try {
    const html = await (await fetch('/', { cache: 'no-store' })).text();
    const live = html.match(/<script[^>]+type="module"[^>]+src="([^"]*\/assets\/[^"]+)"/)?.[1];
    if (live && live !== myScript && !S.modal && !S.inflight.size) location.reload();
  } catch { /* offline: try next time */ }
}); // roll over at midnight, grey out started classes

/* ------------------------------------------------------------------ auth -- */
onAuthStateChanged(auth, (user) => {
  stop();
  S.authReady = true; S.loadErr = false; S.user = user; S.member = undefined; S.mine = new Map(); S.mineIn = false; S.overrides = new Map(); S.memberOv = null; S.savedProfile = null; S.isAdmin = false;
  if (user?.phoneNumber) {
    // A listener, not a one-time read: on a weak connection the read failed once and the admin button never came.
    subs.push(onSnapshot(doc(db, `admins/${user.phoneNumber}`), { includeMetadataChanges: true }, (s) => {
      if (!s.exists() && s.metadata.fromCache) return;
      if (S.isAdmin !== s.exists()) { S.isAdmin = s.exists(); render(); }
    }, (err) => console.error('admin check', err)));
  }
  render();
  if (!user) return;
  // On a weak connection the listener first reports "no such member" from its empty cache. Only the server can say
  // she is new; until it answers she stays "loading" (metadata changes: its "really doesn't exist" comes as one).
  subs.push(onSnapshot(doc(db, `members/${user.uid}`), { includeMetadataChanges: true }, (s) => {
    if (!s.exists() && s.metadata.fromCache) return;
    applyMember(s.exists() ? s.data() : null); render(); showNotifs();
    if (!s.metadata.fromCache) fillGender(s.data());
  }, (err) => { console.error(err); S.loadErr = true; render(); }));
  subs.push(onSnapshot(myBookingsQuery(user.uid), (q) => {
    applyMine(q.docs);
    render();
  }));
  handlePaymentReturn();
});

const myBookingsQuery = (uid) => query(collection(db, 'bookings'), where('uid', '==', uid), where('date', '>=', steadyFrom())); // the past weeks are for "ההתמדה שלי"

/** Her bookings, from the listener or a server read, with what she just did laid on top.
 *  The server writes through a Cloud Function, and a read can come back a moment before that write
 *  reaches it. Without this, such a read put a just-cancelled class back to "ביטול" (and a booked
 *  one back to "הרשמה"), so she tapped again and got "כבר בוטלה" / "כבר רשומה". */
function applyMine(docs) {
  const m = new Map(docs.map((d) => [d.id, { id: d.id, ...d.data() }])), now = Date.now();
  for (const [id, o] of S.overrides) {
    const cur = m.get(id);
    if (o.until < now) { S.overrides.delete(id); continue; }
    // Kept for the full 30s even once the server agrees: on the live site an older answer ("booked")
    // can still arrive after a fresh one ("cancelled"), and the card flashed green each time.
    m.set(id, { ...(cur || o.doc), status: o.status });
  }
  S.mine = m; S.mineIn = true;
}
if (import.meta.env.DEV) Object.assign(window, { __S: S, __applyMine: (docs) => { applyMine(docs); render(); }, __remember: (...a) => { remember(...a); render(); }, __applyMember: (d) => { applyMember(d); render(); } }); // tests only

/** Her balance, with the one the server reported after her last booking/cancel laid on top for 30s.
 *  Reads of her member doc can arrive late and out of order on the live site (1, 0, 1…), and the
 *  "הרשמה" button switched between green (has entries) and white (none) with each one. */
function applyMember(data) {
  // Right after she gave her name, the listener can still say there is no such member: the server's answer holds until it catches up.
  if (!data?.name && S.savedProfile) data = { ...data, ...S.savedProfile };
  const ov = S.memberOv;
  if (ov && ov.until < Date.now()) S.memberOv = null;
  S.member = data && S.memberOv ? { ...data, credits: S.memberOv.credits } : data;
  setGender(data?.gender);
}
/** Members from before the choice existed: the server guesses it from the name, once. */
let genderAsked = false;
function fillGender(data) {
  if (genderAsked || !data?.name || data.gender) return;
  genderAsked = true;
  call('saveProfile', { name: data.name }).catch(() => {});
}
/** How the site and the messages address her or him, from now on. Written directly: it shows at once and goes back if it can't be saved. */
async function chooseGender(v) {
  if (!S.user || v === gender()) return;
  try { await updateDoc(doc(db, `members/${S.user.uid}`), { gender: v }); } catch (e) { console.error(e); toast(`הבחירה לא נשמרה. ${g('נסי', 'נסה')} שוב.`); }
}
function rememberCredits(credits) {
  if (typeof credits !== 'number' || !S.member) return;
  S.memberOv = { credits, until: Date.now() + 30_000 };
  S.member = { ...S.member, credits };
}

function remember(id, status, doc) {
  S.overrides.set(id, { status, doc: { ...doc, id, status }, until: Date.now() + 30_000 });
  S.mine.set(id, { ...doc, id, status });
  // Check with the server once the write has had time to land; overrides keep stale answers out.
  setTimeout(() => refreshMine(), 2000);
  setTimeout(() => refreshMine(), 8000);
  setTimeout(() => render(), 31_000);
}

/** Reads her bookings (and, when she comes back to the tab, her balance) straight from the server,
 *  for phones where the live listener stalls for a while. */
let refreshing = null;
function refreshMine({ member = false } = {}) {
  const u = S.user;
  if (!u || refreshing) return refreshing;
  refreshing = Promise.all([getDocsFromServer(myBookingsQuery(u.uid)), member ? getDocFromServer(doc(db, `members/${u.uid}`)) : null])
    .then(([q, m]) => {
      if (S.user?.uid !== u.uid) return;
      applyMine(q.docs);
      if (m?.exists()) applyMember(m.data());
      render();
    }).catch(() => {}).finally(() => { refreshing = null; });
  return refreshing;
}

/* --------------------------------------------------------------- helpers -- */
/** A booking keeps the class's name and time from when she registered. Show those of the class as it is now (the studio may have changed them). */
function asNow(b) {
  const s = b && S.sessions.get(b.sessionId);
  return s ? { ...b, className: s.name || b.className, time: s.time || b.time } : b;
}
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
    cap: s?.cap ?? c.cap, count: s?.count ?? 0, cancelled: !!s?.cancelled,
    name: s?.name ?? c.name, time: s?.time ?? c.time, dur: s?.dur ?? c.dur,
    teacher: s?.teacher ?? c.teacher, room: s?.room ?? c.room ?? '', startAt: s?.startAt ?? studioEpoch(date, c.time),
    booking: b && ['booked', 'wait'].includes(b.status) ? b : null,
  };
}
const ready = () => !!(S.user && S.member && S.member.name);
const loadingMember = () => !!S.user && S.member === undefined; // not known yet whether she has a name
const lastDay = () => addDays(today(), S.settings.bookDays || 14);
const classesOn = (d) => [...S.classes.values()].filter((c) => c.day === dow(d) && (!c.date || c.date === d)).sort((a, b) => a.time.localeCompare(b.time));
function nextClassDay(from) {
  for (let d = from; d <= lastDay(); d = addDays(d, 1)) if (classesOn(d).length) return d;
  return null;
}

// The site promises WhatsApp messages only once they are really sent (VITE_WHATSAPP in .env.production).
// Each message can also be switched off in the admin settings, and then it isn't promised either.
const WHATSAPP = import.meta.env.VITE_WHATSAPP === 'on';
/** Her own switch, else the studio's (`wants` in functions/messages.js). */
const getsMsg = (name) => S.member?.notifs?.[name] ?? S.messages?.[name] !== false;
const WA = (name) => WHATSAPP && getsMsg(name);
const ifSeat = () => WA('waitlist_promoted') ? 'אם יתפנה מקום ' + g('תירשמי אוטומטית ותקבלי', 'תירשם אוטומטית ותקבל') + ' הודעת וואטסאפ. כדאי לבדוק גם באזור האישי' : `אם יתפנה מקום ${g('תירשמי', 'תירשם')} אוטומטית. כדאי לבדוק באזור האישי`;
const WAIT_BTN = '<button type="button" class="btn is-wait" disabled>רגע…</button>';

/** What a class offers this person right now: the button, a short state line, a dialog notice. */
function offer(d, c, o = occurrence(d, c)) {
  const left = o.cap - o.count, b = o.booking, m = S.member, h = S.settings.cancelHours;
  const book = (label, pri) => (S.inflight.has(`${c.id}|${d}`) ? WAIT_BTN : `<button type="button" class="btn${pri ? ' btn-pri' : ''}" data-book="${esc(c.id)}" data-date="${d}">${label}</button>`);
  const cancelBtn = (label) => (S.inflight.has(b.id) ? WAIT_BTN : `<button type="button" class="btn btn-cancel" data-cancel="${esc(b.id)}">${label}</button>`);
  if (o.cancelled) return { btn: '', state: '<span class="full">השיעור בוטל</span>', title: 'השיעור בוטל', text: `השיעור לא יתקיים בתאריך הזה. ${g('מי שנרשמה קיבלה', 'מי שנרשם קיבל')} את הכניסה בחזרה.` };
  if (o.startAt <= Date.now()) return { btn: '<button type="button" class="btn" disabled>התחיל</button>', state: '', title: 'השיעור כבר התחיל', text: 'אפשר לבחור שיעור אחר במערכת.' };
  if (b?.status === 'booked') return {
    btn: cancelBtn('ביטול'), state: `<span class="state">${icon('check', 12)} נרשמת</span>`, booked: b,
    title: 'נרשמת לשיעור', text: `ביטול עד ${h} שעות לפני השיעור מחזיר את הכניסה.`,
  };
  if (b?.status === 'wait') return {
    btn: cancelBtn('<span>יציאה<span class="only-wide"> מההמתנה</span></span>'), state: '<span class="state"><span class="only-wide">ברשימת ההמתנה</span><span class="only-narrow">בהמתנה</span></span>',
    title: `${g('את', 'אתה')} ברשימת ההמתנה`, text: `${ifSeat()}.`,
  };
  if (left <= 0) return { btn: book('להמתנה'), state: '<span class="full">השיעור מלא</span>', title: 'השיעור מלא', text: `אפשר להיכנס לרשימת ההמתנה. ${ifSeat()}.` };
  const trial = +S.settings.trialCredits || 0;
  const text = !S.user ? `בלחיצה על הרשמה נבקש מספר נייד לאימות.${trial ? ' בפעם הראשונה מחכה לך שיעור ניסיון.' : ''}`
    : !entitlement(m, d) ? 'אין לך כרטיסייה בתוקף לתאריך הזה. בלחיצה על הרשמה אפשר לבחור כרטיסייה.'
    : entitlement(m, d) === 'monthly' ? 'השיעור כלול במנוי החודשי שלך.' : `תירד כניסה אחת מהכרטיסייה. ביטול עד ${h} שעות לפני מחזיר אותה.`;
  return { btn: book(`הרשמה ${icon('arrowUpLeft')}`, true), state: `<span>${icon('users', 12)} תרגול בקבוצה קטנה</span>`, title: 'ההרשמה פתוחה', text };
}

/* ---------------------------------------------------------------- render -- */
function render() {
  if (!S.day || S.day < today() || S.day > lastDay()) S.day = nextClassDay(today()) || today();
  renderHeader(); renderWeek(); renderFilters(); renderClasses(); renderAccount(); renderShop(); renderTexts();
  // Sign-in flow in the dialog: once the account is there, finish what she started.
  if (S.user && S.member !== undefined && !S.loadErr) {
    if (!ready()) { if (S.modal !== 'profile' && (S.modal === 'login' || !S.profileDismissed)) openProfile(); }
    else if (S.modal === 'login' || S.modal === 'profile') { closeModal(true); runPending(); }
    else runPending();
  }
}

function renderHeader() {
  const b = $('headerBtn');
  const label = !S.authReady ? `מצאו שיעור ${icon('arrowUpLeft')}` : !S.user ? `כניסה ${icon('arrowUpLeft')}` : ready() || loadingMember() ? `האזור שלי ${icon('arrowUpLeft')}` : `השלמת הרשמה ${icon('arrowUpLeft')}`;
  if (b.innerHTML !== label) b.innerHTML = label;
  $('headerAdmin').hidden = !S.isAdmin;
}

// The day strip holds every open week side by side and scrolls sideways; seven days show at a time.
const firstDay = () => weekStart(today());
const dayStep = () => { const d = $('days').children; return d.length > 1 ? Math.abs(d[1].offsetLeft - d[0].offsetLeft) : 0; };
/** The first day now in view (scrollLeft is negative in RTL). */
const shownFrom = () => { const s = dayStep(); return addDays(firstDay(), s ? Math.round(Math.abs($('days').scrollLeft) / s) : 0); };
let goingTo = null; // where a running scroll will end, so quick taps on the arrows add up
function scrollDays(d, smooth) {
  goingTo = { d, until: Date.now() + 700 };
  const n = Math.round((Date.parse(d) - Date.parse(firstDay())) / 864e5);
  $('days').scrollTo({ left: -n * dayStep(), behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });
}
let shownDay = null, stripWidth = 0; // for a resize: see the listener below
function renderWeekLabel(from = shownFrom()) {
  shownDay = from; stripWidth = $('days').clientWidth;
  const to = addDays(from, 6);
  const label = monthName(from) === monthName(to)
    ? `${+from.slice(8)} – ${+to.slice(8)} ב${monthName(from)} ${to.slice(0, 4)}`
    : `${dayMonth(from)} – ${dayMonth(to)} ${to.slice(0, 4)}`;
  if ($('weekLabel').textContent !== label) $('weekLabel').textContent = label;
  $('prevWeek').disabled = from <= firstDay();
  $('nextWeek').disabled = addDays(weekStart(from), 7) > lastDay();
}

let stripDay = null, stripHtml = '';
function renderWeek() {
  const t = today(), last = lastDay(), first = firstDay();
  const count = Math.round((Date.parse(weekStart(last)) - Date.parse(first)) / 864e5) + 7;
  const mineOn = (d) => [...S.mine.values()].some((b) => b.date === d && b.status === 'booked');
  const html = Array.from({ length: count }, (_, i) => addDays(first, i)).map((d) => {
    const off = d < t || d > last, has = classesOn(d).length > 0;
    return `<button type="button" class="day${d === S.day ? ' selected' : ''}" data-day="${d}" aria-pressed="${d === S.day}" aria-label="יום ${DAYS[dow(d)]}, ${dayMonth(d)}"${off ? ' disabled' : ''}>
      <span>${d === t ? 'היום' : SHORT[dow(d)]}</span><strong>${+d.slice(8)}</strong><span class="day-dot${mineOn(d) ? ' mine' : has ? '' : ' none'}"></span></button>`;
  }).join('');
  // Live updates re-render often: leave the strip alone while nothing in it changed, so a swipe isn't cut off.
  if (html !== stripHtml) {
    const at = $('days').scrollLeft;
    $('days').innerHTML = stripHtml = html;
    if ($('days').scrollLeft !== at) $('days').scrollTo({ left: at, behavior: 'instant' });
  }
  if (S.day !== stripDay) {
    const from = shownFrom();
    if (S.day < from || S.day > addDays(from, 6)) { scrollDays(weekStart(S.day), stripDay !== null); }
    stripDay = S.day;
  }
  renderWeekLabel();
}

function renderFilters() {
  const all = [...S.classes.values()];
  const styles = [...new Set(all.map((c) => styleOf(c).label))].sort((a, b) => a.localeCompare(b, 'he'));
  const teachers = [...new Set(all.map((c) => c.teacher).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he'));
  if (S.fStyle !== 'all' && !styles.includes(S.fStyle)) S.fStyle = 'all';
  if (S.fTeacher !== 'all' && !teachers.includes(S.fTeacher)) S.fTeacher = 'all';
  const sHtml = `<option value="all">כל הסגנונות</option>${styles.map((s) => `<option value="${esc(s)}"${s === S.fStyle ? ' selected' : ''}>${esc(s)}</option>`).join('')}`;
  const tHtml = `<option value="all">כל המורים</option>${teachers.map((t) => `<option value="${esc(t)}"${t === S.fTeacher ? ' selected' : ''}>${esc(t)}</option>`).join('')}`;
  if ($('fStyle').innerHTML !== sHtml) $('fStyle').innerHTML = sHtml;
  if ($('fTeacher').innerHTML !== tHtml) $('fTeacher').innerHTML = tHtml;
}

function renderClasses() {
  if (!S.loaded) {
    $('classCount').textContent = '';
    $('clist').innerHTML = S.loadFailed
      ? `<div class="empty-state">${icon('wifiOff', 24)}<h4>לא הצלחנו לטעון את המערכת</h4><p>${g('בדקי את החיבור לאינטרנט ונסי', 'בדוק את החיבור לאינטרנט ונסה')} שוב.</p><button type="button" class="btn" id="reload">רענון</button></div>`
      : `<div class="empty-state"><span class="spin" aria-hidden="true"></span><p style="margin:10px 0 0">טוען את מערכת השעות…</p></div>`;
    return;
  }
  const d = S.day, day = classesOn(d);
  const list = day.filter((c) => (S.fStyle === 'all' || styleOf(c).label === S.fStyle) && (S.fTeacher === 'all' || occurrence(d, c).teacher === S.fTeacher));
  $('dayTitle').innerHTML = `יום ${DAYS[dow(d)]}<span> ${esc(dayMonth(d))}</span>`;
  $('classCount').textContent = list.length === 1 ? 'שיעור אחד' : `${list.length} שיעורים`;
  if (!list.length) {
    const next = nextClassDay(addDays(d, 1));
    $('clist').innerHTML = day.length
      ? `<div class="empty-state">${icon('logo', 34)}<h4>אין שיעורים שמתאימים לסינון</h4><p>אפשר לנסות סגנון או מורה אחרים.</p><button type="button" class="btn" data-clear>כל השיעורים</button></div>`
      : `<div class="empty-state">${icon('logo', 34)}<h4>אין שיעורים ביום הזה</h4><p>${next ? 'אפשר לקפוץ ליום הבא שיש בו שיעורים.' : 'השיעורים הבאים עוד לא פורסמו.'}</p>${next ? `<button type="button" class="btn" data-day="${next}">ליום ${DAYS[dow(next)]} ${esc(dayMonth(next))} ${icon('arrowLeft')}</button>` : ''}</div>`;
    return;
  }
  $('clist').innerHTML = list.map((c) => {
    const o = occurrence(d, c), f = offer(d, c, o), st = styleOf(c);
    return `<article class="class-card${f.booked ? ' is-booked' : ''}${o.cancelled ? ' is-off' : ''}" data-card="${esc(c.id)}" tabindex="0" aria-label="${esc(o.name)}, ${esc(o.time)}">
      <div class="class-time"><strong>${esc(o.time)}</strong><span>עד ${endOf(o.time, o.dur)}</span><span class="time-period">${period(o.time)}</span></div>
      <div class="class-info style-${st.color}"><span class="style-tag${o.name.includes(st.label) ? ' in-name' : ''}"><span></span>${esc(st.label)}</span><h4>${esc(o.name)}</h4>${/class="(state|full)"/.test(f.state || '') ? `<span class="phone-state">${f.state}</span>` : ''}
        <div class="class-meta">${o.teacher ? `<span>${esc(o.teacher)}</span><span class="meta-divider">·</span>` : ''}<span>${icon('clock', 11)}${esc(o.dur)} דק׳</span></div>
        <span class="level">${esc(levelOf(c))}</span></div>
      <div class="class-action">${f.btn}${f.state}</div>
      ${f.why ? `<p class="class-why">${esc(f.why)}</p>` : ''}</article>`;
  }).join('');
}

function renderAccount() {
  const box = $('account'), note = $('bookingNote');
  if (!S.authReady) { box.innerHTML = ''; note.innerHTML = ''; return; }
  if (!S.user) {
    box.innerHTML = '';
    note.innerHTML = `<div class="booking-note"><span class="status-dot"></span><div><strong>ההרשמה פתוחה</strong><p>בוחרים שיעור ולוחצים "הרשמה".<br>בפעם הראשונה נבקש מספר נייד לאימות.</p><button type="button" class="btn btn-pri" id="loginBtn">כניסה עם מספר נייד</button></div></div>`;
    return;
  }
  note.innerHTML = S.products.length
    ? `<div class="booking-note"><span class="status-dot"></span><div><strong>${g('צריכה', 'צריך')} עוד כניסות?</strong><p>כרטיסיות ומנויים במחירון.</p><button type="button" class="btn" data-shop>למחירון</button></div></div>` : '';
  const admin = S.isAdmin ? '<a href="/admin.html">לאתר הניהול</a>' : '<span></span>';
  if (S.loadErr) { box.innerHTML = `<div class="account-card" id="accountCard"><div class="eyebrow">האזור שלי</div><h3>לא הצלחנו לטעון</h3><p style="color:var(--muted-foreground);font-size:15px;margin-bottom:14px">${g('בדקי את החיבור ונסי', 'בדוק את החיבור ונסה')} שוב.</p><div class="account-links"><button type="button" id="reload" style="color:var(--primary)">רענון</button><button type="button" id="logout">יציאה</button></div></div>`; return; }
  if (S.member === undefined) { box.innerHTML = `<div class="account-card" id="accountCard"><div class="eyebrow">האזור שלי</div><h3>טוען…</h3></div>`; return; }
  if (!ready()) { box.innerHTML = `<div class="account-card" id="accountCard"><div class="eyebrow">האזור שלי</div><h3>עוד צעד קטן</h3><p style="color:var(--muted-foreground);font-size:15px;margin-bottom:14px">כדי להירשם לשיעורים נשאר רק לכתוב את שמך.</p><button type="button" class="btn btn-pri" id="profileBtn" style="width:100%">השלמת הרשמה</button><div class="account-links" style="margin-top:14px">${admin}<button type="button" id="logout">יציאה</button></div></div>`; return; }

  const m = S.member, t = today(), mon = m.unlimitedUntil && m.unlimitedUntil >= t;
  const credits = m.credits || 0, credExp = credits > 0 && m.creditsExpire && m.creditsExpire < t, now = Date.now();
  const list = [...S.mine.values()].filter((b) => ['booked', 'wait'].includes(b.status))
    .map(asNow).map((b) => ({ ...b, at: studioEpoch(b.date, b.time) }))
    .filter((b) => b.at > now).sort((a, b) => a.at - b.at);
  const upcoming = list.filter((b) => b.status === 'booked').length;
  const f1 = mon ? `<div><b>חודשי</b><span>עד ${fmt(m.unlimitedUntil)}</span></div>` : `<div class="${credits <= 1 || credExp ? 'low' : ''}"><b dir="ltr">${credExp ? 0 : credits}</b><span>${credits < 0 ? 'כניסות בחוב' : 'כניסות נותרו'}</span></div>`;
  const f2 = mon ? `<div><b dir="ltr">${credits}</b><span>${credits < 0 ? 'כניסות בחוב' : 'בכרטיסייה'}</span></div>` : `<div class="${credExp ? 'low' : ''}"><b>${credits < 0 ? '–' : fmt(m.creditsExpire)}</b><span>בתוקף עד</span></div>`;
  const items = list.map((b) => `<li><span><b>${esc(b.className)}</b><small>יום ${DAYS[dow(b.date)]} ${fmt(b.date)} · ${esc(b.time)}${b.status === 'wait' ? ' · ברשימת המתנה' : ''}</small></span>
    <span class="acts">${S.inflight.has(b.id) ? WAIT_BTN : `<button type="button" class="btn" data-cancel="${esc(b.id)}">${b.status === 'wait' ? 'יציאה מההמתנה' : 'ביטול'}</button>`}</span></li>`).join('')
    || `<li class="empty">עוד לא נרשמת לשיעורים.<br>${g('בחרי', 'אפשר לבחור')} יום ושיעור במערכת.</li>`;
  box.innerHTML = `<div class="account-card" id="accountCard"><div class="eyebrow">האזור שלי</div><h3>שלום, ${esc(firstName(m.name))}</h3>
    <div class="account-figs">${f1}${f2}<div><b>${upcoming}</b><span>שיעורים קרובים</span></div></div>${mon ? '' : punchBar(m)}${S.mineIn ? steadyCard(S.mine.values()) : ''}
    <h4>השיעורים הקרובים שלי</h4><ul class="my-list">${items}</ul>
    <h4 id="gdLabel">איך לפנות אליך</h4><div class="gender" role="group" aria-labelledby="gdLabel">${[['f', 'בלשון נקבה'], ['m', 'בלשון זכר']].map(([v, label]) => `<button type="button" data-gender="${v}" aria-pressed="${v === gender()}">${label}</button>`).join('')}</div>
    ${WHATSAPP ? `<button type="button" class="btn notifs-btn" id="notifsBtn">${icon('bell')}התראות וואטסאפ</button>` : ''}
    <div class="account-links">${admin}<button type="button" id="editDetails">עדכון פרטים</button><button type="button" id="logout">יציאה</button></div></div>`;
}

/** Classes counted towards a free one (functions/loyalty.js counts them once a class is over). Entries only, so not with a monthly plan. */
function punchBar(m) {
  const every = Math.min(99, Math.max(3, Math.round(+S.settings.loyaltyEvery) || 10)), n = Math.min(every, Math.max(0, m.punches || 0)), left = Math.max(1, every - n);
  const text = m.freeAt > Date.now() - 7 * 864e5 && n < every / 2 ? 'קיבלת שיעור חינם! הוא כבר בכרטיסייה שלך.'
    : left === 1 ? 'עוד שיעור אחד ומקבלים שיעור חינם' : `עוד ${left} שיעורים ומקבלים שיעור חינם`;
  return `<div class="punch"><div><b>בדרך לשיעור חינם</b><span>${n} מתוך ${every}</span></div>
    <div class="punch-bar" role="progressbar" aria-label="שיעורים שנספרו לשיעור חינם" aria-valuemin="0" aria-valuemax="${every}" aria-valuenow="${n}"><i style="width:${(n / every) * 100}%"></i></div><small>${text}</small></div>`;
}

function renderShop() {
  const online = canBuyOnline();
  $('payNote').innerHTML = `${icon('lock', 14)}<span>${online ? 'התשלום מאובטח: אשראי, Apple Pay או Google Pay. פרטי האשראי לא נשמרים אצלנו.' : 'רכישה באתר תיפתח בקרוב. בינתיים אפשר לרכוש בסטודיו, והכניסות ייטענו לחשבון שלך.'}</span>`;
  $('shop').innerHTML = S.products.map((p) => {
    const detail = p.type === 'monthly' ? `ללא הגבלת שיעורים · ${p.validDays} יום` : `${p.credits} ${p.credits === 1 ? 'כניסה' : 'כניסות'} · בתוקף ${p.validDays} יום`;
    const per = p.type !== 'monthly' && p.credits > 1 ? `<small>${money(Math.round(p.price / p.credits))} לשיעור</small>` : '';
    return `<div class="price-card"><h4>${esc(p.name)}</h4><span class="price">${money(p.price)}</span><small>${esc(detail)}</small>${per}${online ? `<button type="button" class="btn btn-pri" data-buy="${esc(p.id)}">לרכישה ${icon('arrowLeft')}</button>` : ''}</div>`;
  }).join('') || '<div class="empty-state" style="grid-column:1/-1"><h4>המחירון יעודכן בקרוב</h4><p>אפשר לרכוש כרטיסייה בסטודיו.</p></div>';
  paintPaying();
  if (nearPrices) warmUp();
}

/** Texts the studio can edit (texts.js). */
const textOf = (key) => fillText(S.texts[key] || (key === 'policy' ? policyText(g, WA('waitlist_promoted')) : DEFAULT_TEXTS[key]), S.settings);
function renderTexts() {
  $('policyText').textContent = textOf('policy');
  for (const key of ['arriveTitle', 'arriveClock', 'arriveShirt']) $(key).textContent = textOf(key);
}

/* ---------------------------------------------------------------- dialog -- */
// A plain overlay, not <dialog>: the top layer would hide a reCAPTCHA challenge behind it.
function openModal(kind, html) {
  S.modal = kind;
  $('modal').innerHTML = `<div class="modal-back" data-back><div class="class-dialog" role="dialog" aria-modal="true">${html}
    <button type="button" class="x" data-dismiss aria-label="סגירה">${icon('x')}</button></div></div>`;
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('modal').querySelector('input, .btn-pri, .btn, button')?.focus(), 50);
}
function closeModal(keepPending = false) {
  if (!keepPending && (S.modal === 'login' || S.modal === 'profile')) S.pending = null;
  if (S.modal === 'profile' && !ready()) S.profileDismissed = true;
  S.modal = null;
  $('modal').innerHTML = '';
  document.body.style.overflow = '';
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.modal) { closeModal(); render(); } });

function openClass(classId, d = S.day) {
  const c = S.classes.get(classId);
  if (!c) return;
  const o = occurrence(d, c), f = offer(d, c, o), st = styleOf(c);
  openModal('class', `<span class="style-tag style-${st.color}" style="justify-self:start"><span></span>${esc(st.label)}</span>
    <h2 class="dialog-title">${esc(o.name)}</h2>
    <p class="muted">${esc(descOf(c))}</p>
    <div class="dialog-details">
      <span>${icon('clock')}יום ${DAYS[dow(d)]}, ${esc(dayMonth(d))} · ${esc(o.time)}–${endOf(o.time, o.dur)}</span>
      <span>${icon('users')}${esc(o.teacher)} · ${esc(o.dur)} דקות</span>
      <span>${icon('level')}${esc(levelOf(c))}</span>
    </div>
    <div class="dialog-notice"><strong>${esc(f.title)}</strong><p>${esc(f.text)}</p></div>
    <div class="dialog-actions">${f.btn.replace('class="btn"', 'class="btn btn-pri"').replace('btn btn-cancel', 'btn')}<button type="button" class="btn" data-dismiss>חזרה למערכת</button></div>`);
}

function openInfo(key) {
  const [first, ...more] = textOf(`${key}Body`).split(/\n\s*\n/);
  openModal('info', `<div class="welcome-icon" style="margin-bottom:0">${icon('logo', 28)}</div><h2 class="dialog-title">${esc(textOf(`${key}Title`))}</h2>
    <p class="muted lines">${esc(first)}</p>${more.map((p) => `<p class="info-text lines">${esc(p)}</p>`).join('')}
    <div class="dialog-actions"><button type="button" class="btn btn-pri" data-goto="schedule">לשיעורים ${icon('arrowLeft')}</button></div>`);
}

/** Online purchase: on for everyone once the studio switches it on; until then, admins only (to test it). */
const canBuyOnline = () => S.settings.onlinePayments === true || S.isAdmin;

/* ------------------------------------------------------- Grow wallet -- */
// The payment form opens over the site (grow.js): no redirect. The server opens the
// payment (createCheckout -> authCode); Grow then notifies the server, which loads the credits,
// and the page waits for the order to turn "paid".

const warmUp = () => { if (canBuyOnline()) warmUpWallet(import.meta.env.VITE_GROW_ENV); };
// The price list is on its way into view: a purchase is likely. (renderShop asks again, for when it was in view
// before we knew whether she can buy online.)
let nearPrices = false;
new IntersectionObserver((es) => { nearPrices = es.some((e) => e.isIntersecting); if (nearPrices) warmUp(); }, { rootMargin: '200px' }).observe($('prices'));

/** While a payment opens, the tapped "לרכישה" button turns and the others wait. Called again after each
 *  render, which rebuilds the price list. */
function paintPaying() {
  document.querySelectorAll('[data-buy],[data-pay]').forEach((b) => {
    const on = !!S.paying && S.paying === b.dataset.pay;
    b.disabled = !!S.paying;
    if (on && !b.dataset.label) { b.dataset.label = b.innerHTML; b.innerHTML = '<span class="spin" aria-hidden="true"></span>פותחת תשלום…'; }
    else if (!on && b.dataset.label) { b.innerHTML = b.dataset.label; delete b.dataset.label; }
  });
}

/** Opens the payment for a product: Grow's wallet over the page, or (non-wallet setups) a redirect.
 *  The dialog she bought from stays, "thinking", until Grow's form is on the screen. Closing it gives up. */
async function startPayment(productId, debtOnly = false, payer = undefined) {
  if (S.paying) return;
  const kind = S.modal, wanted = () => !kind || S.modal === kind;
  S.paying = productId; paintPaying();
  try {
    warmUp();
    const r = await call('createCheckout', { productId, terms: true, debtOnly, payer });
    if (!wanted()) return;
    if (!r.authCode) { location.href = r.url; return; }
    const opened = await openWallet({ authCode: r.authCode, orderId: r.orderId, environment: r.env || 'DEV', wanted, on: { success: watchOrder, fail: toast } });
    if (opened && kind && S.modal === kind) closeModal(true);
  } finally { S.paying = null; paintPaying(); }
}

/** No valid card for that date: offer the cards right there, without leaving the class. */
function openBuy(forClass) {
  const c = forClass && S.classes.get(forClass.classId), online = canBuyOnline();
  const m = S.member || {}, expired = (m.credits || 0) > 0 && m.creditsExpire && forClass && m.creditsExpire < forClass.date;
  warmUp();
  const why = expired ? `הכרטיסייה שלך בתוקף עד ${fmt(m.creditsExpire)}, לפני מועד השיעור.` : m.credits < 0 ? `אין לך כניסות, ויש חוב של ${entries(-m.credits)} שיקוזז מהכרטיסייה.` : 'נגמרו הכניסות בכרטיסייה שלך.';
  const cards = S.products.map((p) => {
    const detail = productDetail(p);
    const per = p.type !== 'monthly' && p.credits > 1 ? ` · ${money(Math.round(p.price / p.credits))} לשיעור` : '';
    return `<div class="buy-item"><div><b>${esc(p.name)}</b><small>${esc(detail)}${per}</small></div><span class="price">${money(p.price)}</span>
      ${online ? `<button type="button" class="btn btn-pri" data-buy="${esc(p.id)}"${c ? ` data-for-class="${esc(c.id)}" data-for-date="${forClass.date}"` : ''}>לרכישה</button>` : ''}</div>`;
  }).join('') || '<p class="muted">המחירון יעודכן בקרוב.</p>';
  openModal('buy', `<h2 class="dialog-title">צריך כרטיסייה</h2>
    <p class="muted">${esc(why)} ${c ? `כדי להירשם ל${esc(c.name)} ${online ? `${g('בחרי', 'בחר')} כרטיסייה, ואחרי התשלום נרשום אותך לשיעור אוטומטית.` : 'צריך כרטיסייה או מנוי בתוקף.'}` : ''}</p>
    <div class="buy-list">${cards}</div>
    ${online ? '' : '<div class="dialog-notice"><strong>רכישה בסטודיו</strong><p>רכישה באתר תיפתח בקרוב. בינתיים אפשר לרכוש בסטודיו, והכניסות ייטענו לחשבון שלך.</p></div>'}
    <div class="dialog-actions"><button type="button" class="btn" data-dismiss>חזרה למערכת</button></div>`);
}

const productDetail = (p) => (p.type === 'monthly' ? `ללא הגבלה · ${p.validDays} יום` : `${p.credits} ${p.credits === 1 ? 'כניסה' : 'כניסות'} · ${p.validDays} יום`);

const entries = (n) => (n === 1 ? 'כניסה אחת' : `${n} כניסות`);
/** She owes entries (booked through the WhatsApp assistant): what this purchase does about it. */
function debtNote(p) {
  const n = S.member?.credits || 0;
  if (n >= 0) return '';
  return `<p class="muted">יש לך חוב של ${entries(-n)}. ${p.type === 'monthly' ? 'המנוי לא מכסה אותו, והוא יקוזז מהכרטיסייה הבאה.' : `אחרי הרכישה היתרה שלך תהיה <bdi dir="ltr">${n + p.credits}</bdi>.${n + p.credits < 1 ? ' זה עדיין לא יספיק להרשמה לשיעור.' : ''}`}</p>`;
}

/** Cards that cover what she owes and leave at least one entry. Same rule in createCheckout on the server. */
const coversDebt = (p, owed) => p.type !== 'monthly' && p.credits > owed;
/** Buying this card would leave her with nothing to book with. If no card on sale is big enough she may still buy, to pay some of it back. */
const tooSmall = (p, owed) => owed > 0 && p.type !== 'monthly' && !coversDebt(p, owed) && S.products.some((x) => coversDebt(x, owed));

/** She owes entries and picked a card that would only pay them back: say so, and offer the ones that are enough (Gilad, 2026-12-25),
 *  or to buy it anyway when paying back is all she wants (Gilad, 2026-12-27). */
function openTooSmall(p, owed) {
  let after = null;
  try { after = JSON.parse(sessionStorage.getItem('afterPay')); } catch { /* nothing to go on to */ }
  const c = after && S.classes.get(after.classId);
  const list = S.products.filter((x) => x.type === 'monthly' || coversDebt(x, owed)).map((x) => `<div class="buy-item"><div><b>${esc(x.name)}</b><small>${esc(productDetail(x))}</small></div><span class="price">${money(x.price)}</span>
      <button type="button" class="btn btn-pri" data-buy="${esc(x.id)}"${c ? ` data-for-class="${esc(c.id)}" data-for-date="${esc(after.date)}"` : ''}>לרכישה</button></div>`).join('');
  const part = p.credits < owed;
  openModal('small', `<h2 class="dialog-title">יש לך חוב של ${entries(owed)}</h2>
    <p class="muted">הרכישה של ${esc(p.name)} ${part ? 'תכסה רק חלק מהחוב' : 'תכסה בדיוק את החוב'}, ולא תישאר לך כניסה כדי להירשם ${c ? `ל${esc(c.name)}` : 'לשיעור'}.</p>
    <div class="dialog-actions"><button type="button" class="btn" data-debt="${esc(p.id)}">${part ? 'להחזיר רק חלק מהחוב' : 'רק לסגור את החוב'} · ${money(p.price)}</button></div>
    <p class="muted">כדי לכסות את החוב וגם להירשם צריך כרטיסייה של ${owed + 1} כניסות לפחות:</p>
    <div class="buy-list">${list}</div>
    <div class="dialog-actions"><button type="button" class="btn" data-dismiss>חזרה</button></div>`);
}

/** Her details in the summary: Grow's review (2026-12-30) asks for first and last name, phone, country and email before the payment.
 *  Filled in once; later purchases show one line with "שינוי". */
function payerBlock(edit = false) {
  const m = S.member || {}, home = homeNumber(m.phone || S.user?.phoneNumber);
  const [first = '', ...rest] = (m.name || '').trim().split(/\s+/), last = rest.join(' ');
  if (!edit && first && last && m.email && m.country) {
    return `<div class="payer-line" id="payer"><div><b>${esc(m.name)}</b><small><bdi dir="ltr">${esc(home.number)}</bdi> · ${esc(countryName(m.country))}</small><small><bdi dir="ltr">${esc(m.email)}</bdi></small></div><button type="button" class="link" data-payer-edit>שינוי</button></div>`;
  }
  return `<fieldset class="payer" id="payer"><legend>הפרטים שלך</legend>
    <label>שם פרטי<input id="pyFirst" autocomplete="given-name" maxlength="30" required value="${esc(first)}"></label>
    <label>שם משפחה<input id="pyLast" autocomplete="family-name" maxlength="30" required value="${esc(last)}"></label>
    <label>טלפון<input id="pyPhone" dir="ltr" readonly value="${esc(home.number)}"></label>
    <label>מדינה<select id="pyCountry" autocomplete="country">${countryOptions(m.country || home.country)}</select></label>
    <label class="wide">מייל<input id="pyMail" type="email" inputmode="email" autocomplete="email" dir="ltr" maxlength="120" required value="${esc(m.email || '')}"></label></fieldset>`;
}

/** What to send with the purchase: undefined when the saved details are used as they are, null when something is missing (and says what). */
function readPayer() {
  if (!$('pyMail')) return undefined;
  const v = (id) => $(id).value.trim();
  const bad = !v('pyFirst') ? ['pyFirst', 'צריך למלא שם פרטי.'] : !v('pyLast') ? ['pyLast', 'צריך למלא שם משפחה.']
    : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v('pyMail')) ? ['pyMail', v('pyMail') ? 'כתובת המייל לא תקינה.' : 'צריך למלא מייל.'] : null;
  if (bad) { $('agreeMsg').textContent = bad[1]; $(bad[0]).focus(); return null; }
  return { first: v('pyFirst'), last: v('pyLast'), email: v('pyMail'), country: v('pyCountry') };
}

/** The step before the payment form: what she is buying, and her approval of the terms (Grow and the law ask for it).
 *  Every purchase goes through here. */
function openCheckout(productId, debtOnly = false) {
  const p = S.products.find((x) => x.id === productId);
  if (!p) { toast('המוצר לא זמין כרגע'); return; }
  const owed = Math.max(0, -(S.member?.credits || 0));
  if (!debtOnly && tooSmall(p, owed)) { openTooSmall(p, owed); return; }
  warmUp();
  openModal('checkout', `<h2 class="dialog-title">סיכום הרכישה</h2>
    <div class="buy-item"><div><b>${esc(p.name)}</b><small>${esc(productDetail(p))}</small></div><span class="price">${money(p.price)}</span></div>${debtNote(p)}
    ${payerBlock()}
    <label class="agree"><input type="checkbox" id="agree"><span>אני מעל גיל 18 ${g('ומאשרת', 'ומאשר')} את <a href="/terms" target="_blank" rel="noopener">התקנון</a>, כולל תנאי הביטול</span></label>
    <p class="agree-msg" id="agreeMsg" role="alert"></p>
    <div class="dialog-actions"><button type="button" class="btn btn-pri" data-pay="${esc(p.id)}"${debtOnly ? ' data-debt-only' : ''}>לתשלום</button><button type="button" class="btn" data-dismiss>חזרה</button></div>`);
}

/** Sign-in in the dialog, remembering what she was about to do. */
function needLogin(pending) {
  S.pending = pending;
  if (loadingMember()) { toast(S.loadErr ? `לא הצלחנו לטעון את הפרטים שלך. ${g('בדקי את החיבור ונסי', 'בדוק את החיבור ונסה')} שוב.` : 'רגע, הפרטים שלך נטענים…'); if (S.loadErr) S.pending = null; return; }
  if (S.user) { openProfile(); return; }
  const c = pending?.classId && S.classes.get(pending.classId);
  const text = c ? `כדי להירשם ל${c.name} נשלח לך קוד חד-פעמי ב-SMS. בפעם הראשונה נבקש גם את שמך.`
    : pending?.buy ? 'כדי לרכוש נשלח לך קוד חד-פעמי ב-SMS. בפעם הראשונה נבקש גם את שמך.'
    : 'נשלח לך קוד חד-פעמי ב-SMS. בפעם הראשונה נבקש גם את שמך.';
  openModal('login', '<div id="loginBox"></div>');
  mountLogin($('loginBox'), { text });
  setTimeout(() => $('lgPhone')?.focus(), 80);
}

function openProfile() {
  if (S.modal === 'profile') return;
  openModal('profile', `<form class="login" id="pfF" novalidate><h2>נעים להכיר</h2><p>כדי להירשם לשיעורים נצטרך את שמך המלא.${WA('class_booked') ? ' עדכונים על ההרשמות שלך יגיעו בוואטסאפ.' : ''}</p>
    <label>שם מלא<input id="pfName" autocomplete="name" required></label>
    <button class="pri" id="pfOk" type="submit">המשך</button><p class="msg" id="pfMsg"></p>
    <button class="link" type="button" id="logout">יציאה</button></form>`);
  $('pfF').addEventListener('submit', (e) => {
    e.preventDefault();
    const ok = $('pfOk');
    if (ok.disabled) return;
    busy(ok, async () => {
      ok.classList.add('is-busy'); ok.innerHTML = '<span class="spin" aria-hidden="true"></span>שומרת…';
      const r = await call('saveProfile', { name: $('pfName').value }).finally(() => { ok.classList.remove('is-busy'); ok.textContent = 'המשך'; });
      if (r.created && r.trialCredits) toast(`${g('ברוכה הבאה', 'ברוך הבא')}! קיבלת ${r.trialCredits === 1 ? 'שיעור ניסיון' : r.trialCredits + ' שיעורי ניסיון'}`);
      // Close now, by the server's answer. Waiting for the listener left the window open after saving (a new customer had to close it herself, 2026-12-25).
      S.savedProfile = r.member;
      if (!ready()) applyMember(S.member || null);
      render();
    }, $('pfMsg')).catch(() => {});
  });
}

/** "עדכון פרטים" from the personal area: her name and, if she wants receipts by email, an email.
 *  Also opened when a purchase needs a first and last name (Grow's invoice). */
/** Which WhatsApp messages she gets, and when to remind her. Saved in members.notifs, only what she changed: the rest follows the studio's
 *  defaults (NOTIFS in admin.js). The welcome isn't here, it was already sent. */
let picker = null;
function openNotifs() {
  const list = [
    ['class_booked', 'אישור הרשמה לשיעור', 'מיד אחרי ההרשמה'],
    ['class_reminder', 'תזכורת לשיעור', 'בזמנים שבוחרים כאן'],
    ['booking_cancelled', 'אישור ביטול הרשמה', 'אחרי שההרשמה לשיעור בוטלה'],
    ['waitlist_joined', 'כניסה לרשימת המתנה', 'כשהשיעור מלא'],
    ['waitlist_promoted', 'התפנה מקום', 'כשנרשמת אוטומטית מרשימת ההמתנה', g('כשזה כבוי, תדעי שנרשמת רק אם תבדקי באתר.', 'כשזה כבוי, תדע שנרשמת רק אם תבדוק באתר.')],
    ['class_called_off', 'השיעור בוטל', 'כשהסטודיו מבטל שיעור שנרשמת אליו', g('כשזה כבוי, תדעי על הביטול רק אם תבדקי באתר.', 'כשזה כבוי, תדע על הביטול רק אם תבדוק באתר.')],
    ['class_time_changed', 'השעה השתנתה', 'כשמשתנה השעה של שיעור שנרשמת אליו', g('כשזה כבוי, תדעי על השינוי רק אם תבדקי באתר.', 'כשזה כבוי, תדע על השינוי רק אם תבדוק באתר.')],
    ['free_class', 'שיעור חינם', 'כשמגיעים לסוף הבר'],
    ['purchase_received', 'אישור רכישה', 'אחרי קנייה של כרטיסייה או מנוי'],
  ].filter(([key]) => !AT_META.includes(key));
  openModal('notifs', `<h2 class="dialog-title" id="ntTitle">התראות וואטסאפ</h2><p class="muted">אילו הודעות וואטסאפ לשלוח לך. כל שינוי נשמר מיד.</p>
    <ul class="notifs">${list.map(([key, name, when, off]) => `<li><label><span><b>${name}</b><small>${when}</small>${off ? `<small class="off">${off}</small>` : ''}</span><input type="checkbox" role="switch" data-notif="${key}"${getsMsg(key) ? ' checked' : ''}></label>${key === 'class_reminder' ? '<div id="remTimes"></div>' : ''}</li>`).join('')}</ul>
    <p class="msg" id="ntMsg" role="alert"></p>`);
  picker = reminderPicker($('remTimes'), {
    onlyReady: true, save: (times) => saveNotif('reminders', times),
    fail: (msg) => { if ($('ntMsg')) $('ntMsg').textContent = msg && notSaved(); },
  });
  showNotifs();
}
/** The window follows changes while it is open: what she never touched moves with the studio, her own choices stay. */
function showNotifs() {
  if (S.modal !== 'notifs' || !picker) return;
  document.querySelectorAll('#modal [data-notif]').forEach((el) => { if (!el.disabled) el.checked = getsMsg(el.dataset.notif); });
  picker.show(S.member?.notifs?.reminders || S.messages?.reminders);
}
const notSaved = () => `השינוי לא נשמר. ${g('נסי', 'נסה')} שוב.`;
const saveNotif = (key, v) => updateDoc(doc(db, `members/${S.user.uid}`), { [`notifs.${key}`]: v });
async function switchNotif(el) {
  const on = el.checked;
  el.disabled = true; $('ntMsg').textContent = '';
  try { await saveNotif(el.dataset.notif, on); } catch (e) { console.error(e); el.checked = !on; if ($('ntMsg')) $('ntMsg').textContent = notSaved(); }
  el.disabled = false;
}

function openDetails(why = '') {
  const m = S.member || {};
  openModal('details', `<form class="login" id="dtF" novalidate><h2>עדכון פרטים</h2>${why ? `<p>${esc(why)}</p>` : ''}
    <label>שם מלא<input id="dtName" autocomplete="name" required value="${esc(m.name || '')}"></label>
    <label>מייל לקבלות (לא חובה)<input id="dtMail" type="email" autocomplete="email" dir="ltr" value="${esc(m.email || '')}"></label>
    <button class="pri" id="dtOk" type="submit">שמירה</button><p class="msg" id="dtMsg"></p>
    <button class="link" type="button" data-dismiss>ביטול</button></form>`);
  $('dtF').addEventListener('submit', (e) => {
    e.preventDefault();
    const ok = $('dtOk');
    busy(ok, async () => {
      ok.innerHTML = '<span class="spin" aria-hidden="true"></span>שומרת…';
      await call('saveProfile', { name: $('dtName').value, email: $('dtMail').value }).finally(() => { ok.textContent = 'שמירה'; });
      closeModal(); toast('הפרטים עודכנו');
    }, $('dtMsg')).catch(() => {});
  });
}

const bookedMsg = (r, c, d) => (r.status === 'wait'
  ? `נכנסת לרשימת ההמתנה ל${c.name}. ${ifSeat()}`
  : `נרשמת ל${c.name}, יום ${DAYS[dow(d)]} ב-${c.time}`);

async function runPending() {
  const p = S.pending;
  if (!p || S.running || !ready()) return;
  S.pending = null; S.running = true;
  try {
    if (p.classId) {
      const c = S.classes.get(p.classId);
      const mine = S.mine.get(`${p.date}_${p.classId}_${S.user.uid}`);
      if (!c || (mine && ['booked', 'wait'].includes(mine.status))) return;
      S.day = p.date;
      if (!entitlement(S.member, p.date)) { openBuy({ classId: c.id, date: p.date }); return; }
      await doBook(c, p.date);
    } else if (p.buy) {
      sessionStorage.removeItem('afterPay'); // left from a purchase she gave up
      openCheckout(p.buy);
    }
  } catch (e) {
    if (!e.details?.needsPlan) toast(e.message);
  } finally { S.running = false; render(); }
}

/* --------------------------------------------------------------- actions -- */
$('fStyle').addEventListener('change', (e) => { S.fStyle = e.target.value; render(); });
$('fTeacher').addEventListener('change', (e) => { S.fTeacher = e.target.value; render(); });

$('days').addEventListener('scroll', () => renderWeekLabel(), { passive: true });
$('days').addEventListener('pointerdown', () => { goingTo = null; });
// Turning the phone changes the width of a day but not the scroll position, so other dates would slide into view.
addEventListener('resize', () => { if (shownDay && $('days').clientWidth !== stripWidth) scrollDays(shownDay, false); renderWeekLabel(); });

document.addEventListener('change', (e) => {
  if (S.modal !== 'notifs') return;
  if (e.target.dataset?.notif) switchNotif(e.target); else picker?.onChange(e.target);
});

document.addEventListener('click', (e) => {
  if (e.target.matches('[data-back]')) { closeModal(); render(); return; }
  const t = e.target.closest('button, [data-card]');
  if (!t) return;
  const inModal = !!t.closest('#modal');
  if (t.dataset.card !== undefined && t.tagName !== 'BUTTON') { if (!e.target.closest('a')) openClass(t.dataset.card); return; }
  if (t.dataset.dismiss !== undefined) { closeModal(); render(); return; }
  if (t.dataset.goto) { closeModal(); $(t.dataset.goto).scrollIntoView({ behavior: 'smooth' }); return; }
  if (t.dataset.gender) { chooseGender(t.dataset.gender); return; }
  if (t.dataset.info) { openInfo(t.dataset.info); return; }
  if (t.id === 'headerBtn') {
    if (!S.authReady) $('schedule').scrollIntoView({ behavior: 'smooth' });
    else if (!S.user) needLogin(null);
    else if (!ready() && !loadingMember()) openProfile();
    else $('accountCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (t.id === 'loginBtn') { needLogin(null); return; }
  if (t.id === 'profileBtn') { openProfile(); return; }
  if (t.id === 'notifsBtn') { openNotifs(); return; }
  if (S.modal === 'notifs' && picker?.onClick(t)) return;
  if (t.dataset.payerEdit !== undefined) { $('payer').outerHTML = payerBlock(true); $('pyFirst').focus(); return; }
  if (t.id === 'editDetails') { openDetails(); return; }
  if (t.id === 'logout') { S.pending = null; S.profileDismissed = false; closeModal(); signOut(auth); return; }
  if (t.id === 'reload') { location.reload(); return; }
  if (t.id === 'todayBtn') { S.day = today(); render(); scrollDays(firstDay(), true); return; }
  if (t.id === 'prevWeek' || t.id === 'nextWeek') {
    const from = goingTo && Date.now() < goingTo.until ? goingTo.d : shownFrom(), ws = t.id === 'nextWeek' ? addDays(weekStart(from), 7) : weekStart(addDays(from, -1));
    S.day = nextClassDay(ws < today() ? today() : ws) || (ws < today() ? today() : ws);
    if (S.day > lastDay()) S.day = lastDay();
    render(); scrollDays(weekStart(S.day), true); return;
  }
  if (t.dataset.day) { S.day = t.dataset.day; render(); return; }
  if (t.dataset.clear !== undefined) { S.fStyle = 'all'; S.fTeacher = 'all'; render(); return; }
  if (t.dataset.shop !== undefined) { closeModal(); $('prices').scrollIntoView({ behavior: 'smooth' }); return; }
  if (t.dataset.book && !ready()) { needLogin({ classId: t.dataset.book, date: t.dataset.date || S.day }); return; }
  if (t.dataset.buy && !ready()) { needLogin({ buy: t.dataset.buy }); return; }
  if (t.dataset.book) {
    const c = S.classes.get(t.dataset.book), d = t.dataset.date || S.day;
    if (!c) return;
    if (!entitlement(S.member, d)) { openBuy({ classId: c.id, date: d }); return; }
    if (inModal) closeModal();
    doBook(c, d).catch(() => {});
    return;
  }
  if (t.dataset.cancel) { doCancel(t, t.dataset.cancel); return; }
  if (t.id === 'lateOk') { const id = t.dataset.id; closeModal(); doCancel(null, id, true); return; }
  if (t.dataset.buy) {
    // Bought from the "no credits" popup: book that class as soon as the payment is confirmed.
    if (t.dataset.forClass) sessionStorage.setItem('afterPay', JSON.stringify({ classId: t.dataset.forClass, date: t.dataset.forDate }));
    else sessionStorage.removeItem('afterPay');
    openCheckout(t.dataset.buy);
    return;
  }
  if (t.dataset.debt) {
    sessionStorage.removeItem('afterPay'); // she will have no entry to book that class with
    openCheckout(t.dataset.debt, true);
    return;
  }
  if (t.dataset.pay) {
    const payer = readPayer();
    if (payer === null) return;
    if (!$('agree')?.checked) { $('agreeMsg').textContent = 'צריך לאשר את התקנון כדי להמשיך לתשלום.'; $('agree')?.focus(); return; }
    $('agreeMsg').textContent = '';
    startPayment(t.dataset.pay, t.dataset.debtOnly !== undefined, payer).catch((e) => {
      sessionStorage.removeItem('afterPay');
      if (e?.details?.needsFullName) { closeModal(); openDetails('לחשבונית צריך שם פרטי ושם משפחה.'); }
      else toast(e.message);
    });
  }
});
// Keyboard: Enter on a focused class card opens its details.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.dataset?.card !== undefined && e.target.tagName === 'ARTICLE') openClass(e.target.dataset.card);
});

/** Book, with the card's button showing "רגע…" until the server answers (a cold start can take seconds). */
async function doBook(c, d) {
  const key = `${c.id}|${d}`;
  if (S.inflight.has(key)) return;
  S.inflight.add(key); render();
  try {
    const r = await call('book', { classId: c.id, date: d });
    // Show the result now; the live listener confirms it a moment later.
    const id = `${d}_${c.id}_${S.user.uid}`;
    remember(id, r.status === 'wait' ? 'wait' : 'booked', { ...(S.mine.get(id) || {}), uid: S.user.uid, sessionId: `${d}_${c.id}`, classId: c.id, date: d, time: c.time, className: c.name });
    rememberCredits(r.credits);
    toast(bookedMsg(r, c, d));
  } catch (e) {
    if (e.details?.needsPlan) openBuy({ classId: c.id, date: d }); else toast(e.message);
    setTimeout(() => refreshMine(), 2000); // the screen was behind, or the answer got lost on the way
    throw e;
  } finally { S.inflight.delete(key); render(); }
}

function doCancel(btn, bookingId, acceptLate = false) {
  const b = asNow(S.mine.get(bookingId));
  if (S.inflight.has(bookingId)) return;
  S.inflight.add(bookingId);
  if (S.modal === 'class') closeModal();
  render();
  busy(null, async () => {
    try {
      let r;
      try { r = await call('cancel', { bookingId, acceptLate }); } catch (e) {
        if (!/כבר בוטלה/.test(e.message)) throw e;
        r = { already: true }; // older server answer for "already cancelled"
      }
      // Flip the card back to "הרשמה" now instead of waiting for the listener.
      remember(bookingId, 'cancelled', S.mine.get(bookingId) || {});
      rememberCredits(r.credits);
      toast(b?.status === 'wait' ? 'יצאת מרשימת ההמתנה' : `ההרשמה ל${b?.className || 'שיעור'} בוטלה${r.refunded ? ' והכניסה הוחזרה' : r.late ? ' (ללא החזר כניסה)' : ''}`);
    } catch (e) {
      if (!e.details?.late) { setTimeout(() => refreshMine(), 2000); throw e; } // it may have gone through anyway
      openModal('late', `<h2 class="dialog-title">ביטול מאוחר</h2><p class="muted">${esc(b?.className || 'השיעור')} מתחיל בעוד פחות מ-${esc(e.details.cancelHours)} שעות, ולכן הכניסה לא תוחזר לכרטיסייה. לבטל בכל זאת?</p>
        <div class="dialog-actions"><button type="button" class="btn btn-pri" id="lateOk" data-id="${esc(bookingId)}">לבטל בכל זאת</button><button type="button" class="btn" data-dismiss>${g('להישאר רשומה', 'להישאר רשום')}</button></div>`);
    } finally { S.inflight.delete(bookingId); render(); }
  }).catch(() => {});
}

/* ------------------------------------------------------ payment return -- */
function handlePaymentReturn() {
  const q = new URLSearchParams(location.search);
  const paid = q.get('paid'), cancelled = q.get('cancelled');
  if (cancelled) { toast('התשלום בוטל, לא חויבת'); history.replaceState(null, '', location.pathname); return; }
  if (!paid || !/^[\w-]{1,60}$/.test(paid)) return;
  watchOrder(paid);
}

/** After a payment: wait for the server to confirm it (Grow's notification), then book what she came for. */
function watchOrder(paid) {
  const banner = $('payBanner');
  setTimeout(() => banner.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
  banner.hidden = false;
  banner.textContent = 'מאשרות את התשלום מול חברת הסליקה…';
  const timer = setTimeout(() => { banner.textContent = 'האישור מתעכב. אם חויבת, הכניסות יתווספו תוך כמה דקות. אפשר לפנות לסטודיו.'; }, 30_000);
  const unsub = onSnapshot(doc(db, `orders/${paid}`), (s) => {
    const o = s.data();
    if (o?.status === 'paid') {
      clearTimeout(timer); unsub(); banner.hidden = true;
      history.replaceState(null, '', location.pathname);
      toast(o.product?.type === 'monthly' ? `התשלום התקבל! ${o.product.name} פעיל` : `התשלום התקבל! ${o.debtOnly ? 'החוב עודכן' : o.product?.credits === 1 ? 'נוספה לך כניסה אחת' : `נוספו לך ${o.product?.credits} כניסות`}`);
      try { const a = JSON.parse(sessionStorage.getItem('afterPay') || 'null'); sessionStorage.removeItem('afterPay'); if (a?.classId) { S.pending = a; setTimeout(runPending, 1500); } } catch { /* ignore */ }
    }
  }, () => { clearTimeout(timer); banner.hidden = true; });
  subs.push(() => { clearTimeout(timer); unsub(); });
}
