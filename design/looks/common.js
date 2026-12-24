// Shared by the three design directions: the same sample timetable, prices and actions. Only the look differs between the pages.
export const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
const nowT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }).format(new Date());
const at = (d) => new Date(d + 'T12:00:00Z');
export const add = (d, n) => new Date(+at(d) + n * 864e5).toISOString().slice(0, 10);
export const dow = (d) => at(d).getUTCDay();
export const SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'], DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const f = (o) => (d) => new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', ...o }).format(at(d));
export const dayMonth = f({ day: 'numeric', month: 'long' }), month = f({ month: 'long' }), monthYear = f({ month: 'long', year: 'numeric' });
export const weekStart = (d) => add(d, -dow(d));
export const num = (d) => +d.slice(8);
export const range = (w) => (month(w) === month(add(w, 6)) ? `${num(w)}–${num(add(w, 6))} ב${month(w)}` : `${dayMonth(w)} – ${dayMonth(add(w, 6))}`);
export const when = (d) => (d === today ? 'היום' : d === add(today, 1) ? 'מחר' : `יום ${DAYS[dow(d)]}`);
export const greeting = () => { const h = +nowT.slice(0, 2); return h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 17 ? 'צהריים טובים' : h < 21 ? 'ערב טוב' : 'לילה טוב'; };

const CLASSES = [
  [0, '09:30', '10:45', 'איינגר בוקר', 'שירה', 'לכל הרמות', 5], [0, '18:30', '19:30', 'איינגר ערב', 'שירה', 'מתאים למתחילים', 2],
  [1, '11:00', '12:00', 'איינגר לכל הרמות', 'שירה', 'לכל הרמות', 6], [1, '19:00', '20:15', 'תנוחות עמידה', 'נועה', 'לממשיכים', 0],
  [2, '20:00', '21:00', 'יוגה משקמת', 'מיכל', 'לכל הרמות', 3], [3, '09:30', '10:30', 'איינגר למתחילים', 'נועה', 'מתאים למתחילים', 7],
  [3, '18:00', '19:15', 'איינגר ערב', 'שירה', 'לכל הרמות', 4], [4, '19:30', '20:30', 'נשימה והרפיה', 'מיכל', 'לכל הרמות', 1],
  [5, '09:00', '10:30', 'שישי ארוך', 'שירה', 'לממשיכים', 4], [5, '11:00', '12:00', 'איינגר למתחילים', 'נועה', 'מתאים למתחילים', 8],
].map(([day, time, end, name, teacher, level, left], id) => ({ id, day, time, end, name, teacher, level, left }));
export const PRICES = [
  { name: 'שיעור בודד', price: 70, what: 'כניסה אחת', days: 30 }, { name: 'כרטיסיית 5', price: 320, what: '5 כניסות', days: 60, each: 64 },
  { name: 'כרטיסיית 10', price: 590, what: '10 כניסות', days: 120, each: 59 }, { name: 'מנוי חודשי', price: 420, what: 'ללא הגבלה', days: 30 },
];
export const TEACHERS = [['', 'כל המורים'], ['שירה', 'שירה'], ['נועה', 'נועה'], ['מיכל', 'מיכל']];
export const BEFORE = ['כדאי להגיע כמה דקות לפני השיעור כדי להתמקם בנחת.', 'לבשו משהו נוח והביאו בקבוק מים.'];
export const POLICY = 'ביטול עד 4 שעות לפני תחילת השיעור מחזיר את הכניסה לכרטיסייה.';
export const FIRST = 'אין צורך בניסיון או בגמישות. מתחילים בשיעור "מתאים למתחילים", והציוד מחכה בסטודיו.';
export const last = add(today, 14), card = { left: 6, of: 10, until: add(today, 74) };

export const S = { day: today, week: weekStart(today), teacher: '', month: false, booked: new Set() };
export const key = (d, c) => `${d}_${c.id}`;
export const on = (d, all) => (d < today || d > last ? [] : CLASSES.filter((c) => c.day === dow(d) && (all || !S.teacher || c.teacher === S.teacher)));
export const past = (d, c) => d === today && c.time <= nowT;
export const isIn = (d, c) => S.booked.has(key(d, c));
export const booked = () => [...S.booked].map((k) => ({ d: k.slice(0, 10), c: CLASSES[+k.slice(11)] })).sort((a, b) => (a.d + a.c.time).localeCompare(b.d + b.c.time));
export const next = () => { for (let d = today; d <= last; d = add(d, 1)) for (const c of on(d, true)) if (!past(d, c) && !isIn(d, c) && c.left) return { d, c }; };
/** What the button of a class says and whether it is a quiet one. */
export const act = (d, c) => (past(d, c) ? { t: 'התחיל', off: true } : isIn(d, c) ? { t: 'ביטול', quiet: true, state: 'נרשמת' } : !c.left ? { t: 'להמתנה', quiet: true, state: 'השיעור מלא' } : { t: 'הרשמה', state: c.left < 3 ? (c.left === 1 ? 'נשאר מקום אחד' : `נשארו ${c.left} מקומות`) : '' });
export const book = (d, c, cls = '') => { const a = act(d, c); return `<button type="button" class="book ${a.quiet ? 'quiet' : ''} ${cls}" data-book="${key(d, c)}" ${a.off ? 'disabled' : ''} aria-label="${a.t}: ${c.name}, ${when(d)} ${c.time}">${a.t}</button>`; };

const firstFree = next(); S.day = firstFree.d; S.week = weekStart(S.day);
S.booked.add(key(firstFree.d, firstFree.c));

let toastT;
export function toast(t) { const el = document.getElementById('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 3200); }
export function start(render, n) {
  document.body.insertAdjacentHTML('afterbegin', `<nav class="pick" aria-label="כיווני עיצוב"><span>כיוון</span>${[1, 2, 3, 4, 5].map((i) => `<a href="${i === 1 ? '/' : `/${i}`}"${i === n ? ' aria-current="page"' : ''}>${i}</a>`).join('')}</nav>`);
  document.body.insertAdjacentHTML('beforeend', '<div id="toast" role="status"></div>');
  const draw = () => {
    const strip = document.querySelector('[data-keep]')?.scrollLeft, a = document.activeElement, k = a && JSON.stringify(a.dataset);
    document.getElementById('app').innerHTML = render();
    if (strip) document.querySelector('[data-keep]').scrollLeft = strip;
    if (k && k !== '{}') [...document.querySelectorAll('#app button')].find((b) => JSON.stringify(b.dataset) === k)?.focus({ preventScroll: true });
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return; const { book: bk, day, week, teacher, month: m, say } = b.dataset;
    if (bk) {
      const d = bk.slice(0, 10), c = CLASSES[+bk.slice(11)];
      if (S.booked.delete(bk)) { card.left++; toast('ההרשמה בוטלה והכניסה חזרה לכרטיסייה.'); }
      else if (!c.left) return toast('בהדגמה רשימת ההמתנה לא פעילה.');
      else { S.booked.add(bk); card.left--; S.day = d; S.week = weekStart(d); toast(`נרשמת: ${c.name}, ${when(d)} ב-${c.time}.`); }
    } else if (day) { S.day = day; S.week = weekStart(day); } else if (week) { S.week = add(S.week, 7 * week); S.day = [0, 1, 2, 3, 4, 5, 6].map((i) => add(S.week, i)).find((d) => on(d, true).length) || S.day; }
    else if (teacher !== undefined) S.teacher = teacher; else if (m !== undefined) S.month = !S.month; else return toast(say || 'זו הדגמה של המסך הראשי בלבד.');
    draw();
  });
  draw();
}
export const canPrev = () => S.week > weekStart(today), canNext = () => add(S.week, 7) <= last;
