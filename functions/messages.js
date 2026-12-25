import * as T from './time.js';
import { genderOf } from './gender.js';
import { isOn } from './whatsapp.js';

const DAYS_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
/** 'יום רביעי 24.12 בשעה 18:00' */
export const whenOf = (s) => `יום ${DAYS_HE[T.dayOfWeek(s.date)]} ${+s.date.slice(8, 10)}.${+s.date.slice(5, 7)} בשעה ${s.time}`;
export const dayOf = (d) => `${+d.slice(8, 10)}.${+d.slice(5, 7)}.${d.slice(2, 4)}`;

/** The `notifications` doc for a WhatsApp template. The first parameter of every template is her first name. */
export const message = (template, uid, m, params, extra = {}) => ({
  type: template, template, gender: genderOf(m), uid, phone: m.phone, params: [String(m.name || '').trim().split(/\s+/)[0], ...params.map(String)],
  ...extra, createdAt: Date.now(), status: 'pending',
});

/** The texts that differ for a man have a second template, <name>_m; the others read the same either way. */
const MALE = ['welcome', 'waitlist_promoted', 'class_reminder', 'class_reminder_soon'];
/** The template to send. Until Meta approves the masculine one the usual one goes out; only the welcome waits, it would greet him as a woman. */
export function templateFor(n) {
  if (n.gender !== 'm' || !MALE.includes(n.template)) return n.template;
  return isOn(`${n.template}_m`) || n.template === 'welcome' ? `${n.template}_m` : n.template;
}

const SENT = {
  welcome: () => 'ברוכה הבאה, החשבון באתר נפתח',
  class_booked: ([c, w]) => `אישור הרשמה לשיעור ${c}, ${w}`,
  booking_cancelled: ([c, w, e]) => `ההרשמה לשיעור ${c}, ${w} בוטלה. הכניסה: ${e}`,
  waitlist_joined: ([c, w]) => `כניסה לרשימת ההמתנה לשיעור ${c}, ${w}`,
  waitlist_promoted: ([c, w]) => `התפנה מקום, ונרשמה מרשימת ההמתנה לשיעור ${c}, ${w}`,
  class_called_off: ([c, w]) => `הסטודיו ביטל את השיעור ${c}, ${w}`,
  class_time_changed: ([c, w]) => `השתנתה השעה של שיעור שנרשמה אליו. המועד החדש: ${c}, ${w}`,
  class_reminder: ([c, w]) => `תזכורת לשיעור ${c}, ${w}`,
  class_reminder_soon: ([c, w]) => `תזכורת לשיעור ${c}, ${w}`,
  free_class: ([n, until]) => `השלימה ${n} שיעורים וקיבלה שיעור חינם שנוסף לכרטיסייה. תוקף הכרטיסייה: ${until}`,
  purchase_received: ([p, sum, until]) => `אישור רכישה: ${p}, ${sum} ₪, בתוקף עד ${until}`,
};
/** What a sent notification told the customer, in short and without her name, for the assistant. '' if it isn't a customer's message. */
export const summary = (n) => (n.uid && SENT[n.template]?.((n.params || []).slice(1))) || '';

const HOUR = 3600e3, LAST = '21:00';
/** 'evening 20:30' -> '20:30'; plain 'evening' is 19:00; anything else -> null. */
const eveningAt = (o) => (o === 'evening' ? '19:00' : /^evening (1[6-9]|2[01]):[03]0$/.test(o) ? o.slice(8) : null);
/** When to remind about a class: `settings/messages.reminders`, a list of 'evening HH:MM' (the day before) and hours before the class.
 *  Nothing goes out between 22:00 and 7:00: such a reminder moves to 21:00 the evening before that, unless another one is due
 *  that evening anyway. */
export function reminderTimes(s, list) {
  const start = T.studioEpoch(s.date, s.time);
  const all = (Array.isArray(list) ? list : ['evening']).filter((o) => eveningAt(o) || (Number.isInteger(o) && o >= 1 && o <= 72)).map((o) => {
    if (eveningAt(o)) return { at: T.studioEpoch(T.addDays(s.date, -1), eveningAt(o)) };
    const at = start - o * HOUR, date = T.studioToday(at);
    if (at >= T.studioEpoch(date, '22:00')) return { at: T.studioEpoch(date, LAST), moved: true };
    if (at < T.studioEpoch(date, '07:00')) return { at: T.studioEpoch(T.addDays(date, -1), LAST), moved: true };
    return { at };
  });
  return [...new Set(all.filter((r) => !r.moved || !all.some((x) => !x.moved && Math.abs(x.at - r.at) <= 5 * HOUR)).map((r) => r.at))].sort((a, b) => a - b);
}

/** Whether she gets this automatic message: her own choice in the personal area (`members.notifs`), else the studio's default (`settings/messages`). */
export const wants = (m, studio, type) => (typeof m?.notifs?.[type] === 'boolean' ? m.notifs[type] : studio?.[type] !== false);

/** Queues the reminders that became due in the last hour (it runs every 15 minutes; the hour covers a missed run). Someone who
 *  registered in the last 3 hours just got a confirmation, so she is skipped. One doc per booking and time, so running twice
 *  sends once. Returns how many were queued. */
export async function queueReminders(db, now = Date.now()) {
  const set = (await db.doc('settings/messages').get()).data() || {};
  const today = T.studioToday(now);
  const sessions = (await db.collection('sessions').where('date', '>=', today).where('date', '<=', T.addDays(today, 4)).get()).docs;
  // Only those who chose for themselves are read up front; everyone else follows the studio.
  const members = db.collection('members');
  const own = new Map((await Promise.all([members.orderBy('notifs.reminders').get(), members.where('notifs.class_reminder', 'in', [true, false]).get()]))
    .flatMap((q) => q.docs).map((d) => [d.id, d.data()]));
  const dueFor = (s, m) => (!wants(m, set, 'class_reminder') ? []
    : reminderTimes(s, m?.notifs?.reminders?.length ? m.notifs.reminders : set.reminders).filter((at) => at <= now && at > now - HOUR));
  let n = 0;
  for (const ses of sessions) {
    const s = ses.data();
    if (s.cancelled || !s.time || T.studioEpoch(s.date, s.time) <= now) continue;
    const usual = dueFor(s), dueOf = (uid) => (own.has(uid) ? dueFor(s, own.get(uid)) : usual);
    if (!usual.length && ![...own.keys()].some((uid) => dueOf(uid).length)) continue;
    const list = (await db.collection('bookings').where('sessionId', '==', ses.id).where('status', '==', 'booked').get()).docs
      .filter((d) => Math.max(d.data().createdAt || 0, d.data().promotedAt || 0) < now - 3 * HOUR && dueOf(d.data().uid).length);
    // The approved text of class_reminder says "tomorrow"; on any other day the one without it is used.
    const template = T.addDays(today, 1) === s.date ? 'class_reminder' : 'class_reminder_soon';
    n += (await Promise.all(list.map(async (d) => {
      const mem = await db.doc(`members/${d.data().uid}`).get();
      if (!mem.exists || !mem.data().phone) return 0;
      try {
        await db.doc(`notifications/reminder_${d.id}_${dueOf(d.data().uid).at(-1) / 60e3}`).create(message(template, d.data().uid, mem.data(), [s.name, whenOf(s)], { type: 'class_reminder', bookingId: d.id }));
        return 1;
      } catch (e) {
        if (e.code === 6) return 0; // already queued
        console.error('reminder', d.id, e); return 0;
      }
    }))).reduce((a, b) => a + b, 0);
  }
  return n;
}
