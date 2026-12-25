// "ההתמדה שלי" in the personal area: classes per week (Sunday to Saturday) over the last 12 weeks, and how many weeks in a row had one.
// A class counts once it is over and she was still registered, with an entry or a monthly plan. Not showing up isn't known: "הגיעה" is
// optional in the admin site.
import { addDays, dow, fmt, today, studioEpoch } from './util.js';

export const WEEKS = 12;
/** The Sunday the graph starts at. */
export const steadyFrom = (day = today()) => addDays(day, -dow(day) - 7 * (WEEKS - 1));

/** `{ weeks: [{from, n}] oldest first, total, streak }`. A week that isn't over yet and has no class doesn't break the streak. */
export function steady(bookings, now = Date.now(), day = today()) {
  const start = steadyFrom(day), weeks = Array.from({ length: WEEKS }, (_, i) => ({ from: addDays(start, 7 * i), n: 0 }));
  for (const b of bookings) {
    if (b.status !== 'booked' || !b.date || b.date < start || studioEpoch(b.date, b.time) + 60 * 60e3 > now) continue;
    const w = weeks.filter((x) => x.from <= b.date).pop();
    if (w) w.n++;
  }
  const back = weeks.map((w) => w.n).reverse(), run = back[0] ? back : back.slice(1), end = run.indexOf(0);
  return { weeks, total: back.reduce((a, b) => a + b, 0), streak: end < 0 ? run.length : end };
}

const classes = (n) => (n === 0 ? 'אין שיעורים' : n === 1 ? 'שיעור אחד' : `${n} שיעורים`);
export function steadyCard(bookings) {
  const { weeks, total, streak } = steady(bookings);
  if (!total) return '<div class="punch steady"><div><b>ההתמדה שלי</b></div><small>אחרי השיעור הראשון יופיע כאן גרף של השיעורים בכל שבוע.</small></div>';
  const top = Math.max(3, ...weeks.map((w) => w.n)), last = weeks[WEEKS - 1];
  const bars = weeks.map((w) => {
    const when = w === last ? 'השבוע' : `${fmt(w.from)} עד ${fmt(addDays(w.from, 6))}`;
    return `<button type="button" aria-label="${when}: ${classes(w.n)}"><i style="height:${(w.n / top) * 100}%"></i><span>${when}: <b>${classes(w.n)}</b></span></button>`;
  }).join('');
  return `<div class="punch steady"><div><b>ההתמדה שלי</b>${streak ? `<span>${streak === 1 ? 'שבוע אחד' : streak === 2 ? 'שבועיים ברצף' : `${streak} שבועות ברצף`}</span>` : ''}</div>
    <div class="steady-bars" role="group" aria-label="שיעורים בכל שבוע">${bars}</div><div class="steady-x"><span>${fmt(weeks[0].from)}</span><span>השבוע</span></div>
    <small>${classes(total)} ב-${WEEKS} השבועות האחרונים.${streak && !last.n ? ' שיעור השבוע ימשיך את הרצף.' : ''}</small></div>`;
}
