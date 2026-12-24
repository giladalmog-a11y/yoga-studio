// Demo data and the sums over it. Everything here is invented; the real site will fill the same shapes from Firestore.
import { today, addDays, dow, studioEpoch, endT } from '../web/src/util.js';

export const TYPES = {
  class: { label: 'שיעור בסטודיו', icon: 'users' },
  asana: { label: 'תרגול אסאנות', sub: 'תרגול עצמי בבית', icon: 'person' },
  breath: { label: 'פראניאמה', sub: 'תרגול נשימה', icon: 'wind' },
  rest: { label: 'הרפיה ומדיטציה', sub: 'שקט, שוואסנה', icon: 'moon' },
  study: { label: 'לימוד וקריאה', sub: 'ספר, סרטון, הרצאה', icon: 'book' },
  workshop: { label: 'סדנה', sub: 'מפגש ארוך או ריטריט', icon: 'flame' },
};
export const AREAS = { steady: 'יציבות בתנוחות', open: 'גמישות', breath: 'נשימה', focus: 'ריכוז', body: 'איך הגוף מרגיש' };
export const SCORES = ['בכלל לא', 'מעט', 'בינוני', 'די הרבה', 'הרבה'];
export const CANCEL_HOURS = 4;

export const CLASSES = [
  { id: 'c1', day: 0, time: '18:30', dur: 60, name: 'איינגר ערב', teacher: 'שירה', cap: 12, level: 'מתאים למתחילים', desc: 'תרגול איטי ומדויק עם אביזרים, וזמן להתמקם בכל תנוחה.' },
  { id: 'c2', day: 1, time: '09:30', dur: 75, name: 'איינגר בוקר', teacher: 'שירה', cap: 12, level: 'לכל הרמות', desc: 'עמידות, פתיחת כתפיים ורגע ארוך של שקט בסוף.' },
  { id: 'c3', day: 1, time: '19:00', dur: 75, name: 'תנוחות עמידה', teacher: 'נועה', cap: 10, level: 'לממשיכים', desc: 'עבודה על יציבות ויישור בתנוחות העמידה.' },
  { id: 'c4', day: 2, time: '11:00', dur: 60, name: 'איינגר לכל הרמות', teacher: 'שירה', cap: 12, level: 'לכל הרמות', desc: 'שיעור מאוזן: עמידות, ישיבות, פיתולים והרפיה.' },
  { id: 'c5', day: 2, time: '20:00', dur: 60, name: 'יוגה משקמת', teacher: 'מיכל', cap: 8, level: 'לכל הרמות', desc: 'תנוחות נתמכות באביזרים, לנוח באמת בסוף היום.' },
  { id: 'c6', day: 3, time: '18:00', dur: 75, name: 'איינגר ערב', teacher: 'שירה', cap: 12, level: 'לכל הרמות', desc: 'תרגול מלא עם דגש על דיוק ונשימה.' },
  { id: 'c7', day: 4, time: '09:30', dur: 60, name: 'איינגר למתחילים', teacher: 'נועה', cap: 10, level: 'מתאים למתחילים', desc: 'היכרות עם תנוחות היסוד ועם האביזרים.' },
  { id: 'c8', day: 4, time: '19:30', dur: 60, name: 'נשימה והרפיה', teacher: 'מיכל', cap: 8, level: 'לכל הרמות', desc: 'פראניאמה עדינה ושוואסנה ארוכה.' },
  { id: 'c9', day: 5, time: '10:00', dur: 90, name: 'שישי ארוך', teacher: 'שירה', cap: 12, level: 'לממשיכים', desc: 'שיעור ארוך לסגירת השבוע.' },
];
export const PRODUCTS = [
  { id: 'single', name: 'שיעור בודד', price: 70, credits: 1, days: 30 },
  { id: 'card5', name: 'כרטיסיית 5', price: 320, credits: 5, days: 60 },
  { id: 'card10', name: 'כרטיסיית 10', price: 590, credits: 10, days: 120, best: true },
  { id: 'monthly', name: 'מנוי חודשי', price: 420, monthly: true, days: 30 },
];
export const byId = (id) => CLASSES.find((c) => c.id === id);

/* ------------------------------------------------------------------- state -- */
const KEY = 'lili8-design-2';
const PREFS = { lang: 'f', size: 'm', reminder: 'evening', seat: true, weekly: true, monthly: false, lowCard: true, from: '22:00', to: '07:30', shabbat: false, share: false, evalFreq: 'week' };
const rnd = (seed) => { let x = [...String(seed)].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619), 2166136261); x ^= x >>> 13; x = Math.imul(x, 1540483477); x ^= x >>> 15; return (x >>> 0) / 4294967296; };

/** who: 'regular' has eight months behind her, 'new' just signed up, 'guest' isn't signed in. */
export function seed(who = 'regular', keep = {}) {
  const t = today(), s = {
    v: 1, day: t, who, palette: keep.palette || 'green', name: 'תמר לוי', since: t, prefs: { ...PREFS, ...keep.prefs }, goals: { classes: 2, minutes: 180 },
    credits: 1, expire: addDays(t, 30), monthly: null, log: [], bookings: {}, evals: {}, orders: [], skip: {},
  };
  if (who !== 'regular') return s;
  s.since = addDays(t, -236); s.credits = 6; s.expire = addDays(t, 74);
  s.orders = [{ name: 'כרטיסיית 10', price: 590, date: addDays(t, -46) }, { name: 'כרטיסיית 10', price: 590, date: addDays(t, -128) }, { name: 'כרטיסיית 5', price: 320, date: addDays(t, -190) }];
  const fav = { c1: 0.62, c4: 0.3, c6: 0.5, c9: 0.36, c8: 0.16, c5: 0.1 };
  for (let i = 236; i >= 0; i--) {
    const d = addDays(t, -i), wave = 0.72 + 0.38 * Math.sin(i / 34), w = dow(d);
    if (i > 118 && i < 131) continue; // a holiday
    for (const c of CLASSES) if (c.day === w && fav[c.id] && rnd(d + c.id) < fav[c.id] * wave && studioEpoch(d, c.time) < Date.now()) s.bookings[`${d}_${c.id}`] = { date: d, id: c.id, status: 'booked' };
    if (i && rnd(d + 'a') < 0.34 * wave) s.log.push({ date: d, type: 'asana', min: [20, 30, 30, 45, 60][Math.floor(rnd(d + 'am') * 5)] });
    if (i && rnd(d + 'b') < 0.2 * wave) s.log.push({ date: d, type: 'breath', min: [10, 15, 20][Math.floor(rnd(d + 'bm') * 3)] });
    if (i && rnd(d + 'r') < 0.12) s.log.push({ date: d, type: 'rest', min: 15 });
    if (i && rnd(d + 's') < 0.07) s.log.push({ date: d, type: 'study', min: 40 });
    if (i === 75 || i === 170) s.log.push({ date: d, type: 'workshop', min: 180 });
    if (i && w === 6) for (const [n, a] of Object.keys(AREAS).entries()) (s.evals[d] ||= {})[a] = Math.max(1, Math.min(5, Math.round(2.1 + n * 0.12 + (236 - i) / 125 + (rnd(d + a) - 0.5) * 1.5)));
  }
  // Two classes ahead, so there is something to cancel.
  let k = 0;
  for (let i = 1; i < 9 && k < 2; i++) { const d = addDays(t, i), c = CLASSES.find((x) => x.day === dow(d) && x.teacher === 'שירה'); if (c) { s.bookings[`${d}_${c.id}`] = { date: d, id: c.id, status: 'booked' }; k++; } }
  return s;
}
const load = () => { try { const s = JSON.parse(localStorage.getItem(KEY)); if (s?.v === 1) return s; } catch { /* start over */ } return seed(); };
export let D = load();
export const save = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch { /* private mode: keep going in memory */ } };
export function restart(who) { D = seed(who, D); save(); }

/* ----------------------------------------------------------------- classes -- */
export const BOOK_DAYS = 14;
export const classesOn = (d) => CLASSES.filter((c) => c.day === dow(d));
export const startOf = (d, c) => studioEpoch(d, c.time);
const others = (d, c) => { const r = rnd(d + c.id + 'n'); return r > 0.84 ? c.cap : Math.floor(r * (c.cap - 1)); };
export function slot(d, c) {
  const b = D.bookings[`${d}_${c.id}`], full = others(d, c) >= c.cap && b?.status !== 'booked';
  return { left: Math.max(0, c.cap - others(d, c) - (b?.status === 'booked' ? 1 : 0)), full, status: b?.status || null, started: startOf(d, c) <= Date.now() };
}
export const entitled = (d) => (D.monthly && D.monthly >= d ? 'monthly' : D.credits > 0 && D.expire >= d ? 'credit' : null);
export function book(d, c) {
  const { full } = slot(d, c), how = entitled(d);
  if (!full && how === 'credit') D.credits--;
  D.bookings[`${d}_${c.id}`] = { date: d, id: c.id, status: full ? 'wait' : 'booked', paid: how };
  save(); return full ? 'wait' : 'booked';
}
export function cancel(d, c) {
  const k = `${d}_${c.id}`, b = D.bookings[k], back = b.status === 'booked' && b.paid !== 'monthly' && startOf(d, c) - Date.now() > CANCEL_HOURS * 3600e3;
  if (back) D.credits++;
  delete D.bookings[k]; save(); return { back, wait: b.status === 'wait' };
}
export const upcoming = () => Object.values(D.bookings).map((b) => ({ ...b, c: byId(b.id) })).filter((b) => startOf(b.date, b.c) > Date.now()).sort((a, b) => startOf(a.date, a.c) - startOf(b.date, b.c));
export function buy(p) {
  const t = today();
  if (p.monthly) D.monthly = addDays(D.monthly >= t ? D.monthly : t, p.days);
  else { D.credits = (D.expire >= t ? D.credits : 0) + p.credits; D.expire = D.expire > addDays(t, p.days) ? D.expire : addDays(t, p.days); }
  D.orders.unshift({ name: p.name, price: p.price, date: t }); save();
}

/* ----------------------------------------------------------------- journal -- */
/** Every practice: what she wrote, and each class she was booked for that has ended (it enters by itself). */
export function entries() {
  const past = Object.values(D.bookings).filter((b) => b.status === 'booked').map((b) => ({ b, c: byId(b.id) })).filter(({ b, c }) => studioEpoch(b.date, endT(c.time, c.dur)) <= Date.now())
    .map(({ b, c }) => ({ date: b.date, type: 'class', min: c.dur, name: c.name, teacher: c.teacher, time: c.time, auto: true }));
  return [...past, ...D.log];
}
export function dayTotals(list = entries()) { const m = new Map(); for (const e of list) m.set(e.date, (m.get(e.date) || 0) + e.min); return m; }
export const sum = (list) => list.reduce((a, e) => a + e.min, 0);
export const weekStart = (d) => addDays(d, -dow(d));
export const between = (list, a, b) => list.filter((e) => e.date >= a && e.date <= b);
export const setLog = (date, type, min) => { D.log = D.log.filter((e) => !(e.date === date && e.type === type)); if (min > 0) { D.log.push({ date, type, min }); delete D.skip[date]; } save(); };
export const getLog = (date, type) => sum(D.log.filter((e) => e.date === date && e.type === type));

/** Weeks in a row with at least one practice, this week included once it has one. */
export function streak(list = entries()) {
  const weeks = new Set(list.map((e) => weekStart(e.date)));
  let w = weekStart(today()), n = 0;
  if (!weeks.has(w)) w = addDays(w, -7);
  while (weeks.has(w)) { n++; w = addDays(w, -7); }
  return n;
}

/** The chart's steps for a period: days for a week, weeks for one or three months, months for everything. */
export function series(list, period) {
  const t = today(), add = (from, to, label, full) => ({ from, to, label, full, min: sum(between(list, from, to)) });
  const dm = (d) => `${+d.slice(8)}.${+d.slice(5, 7)}`, mon = (d, long) => new Intl.DateTimeFormat('he-IL', { month: long ? 'long' : 'short', timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z'));
  if (period === 'week') return Array.from({ length: 7 }, (_, i) => addDays(t, i - 6)).map((d) => add(d, d, ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'][dow(d)], `יום ${dm(d)}`));
  if (period !== 'all') { const n = period === 'month' ? 5 : 13; return Array.from({ length: n }, (_, i) => addDays(weekStart(t), (i - n + 1) * 7)).map((d) => add(d, addDays(d, 6), dm(d), `שבוע ${dm(d)}–${dm(addDays(d, 6))}`)); }
  const out = []; let m = D.since.slice(0, 7);
  while (m <= t.slice(0, 7)) { out.push(add(m + '-01', m + '-31', mon(m + '-01'), mon(m + '-01', true))); const [y, x] = m.split('-').map(Number); m = x === 12 ? `${y + 1}-01` : `${y}-${String(x + 1).padStart(2, '0')}`; }
  return out;
}
export const periodFrom = (p) => (p === 'week' ? addDays(today(), -6) : p === 'month' ? addDays(weekStart(today()), -28) : p === 'q' ? addDays(weekStart(today()), -84) : D.since);
