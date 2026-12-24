import * as T from './time.js';

const DAYS_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
/** 'יום רביעי 24.12 בשעה 18:00' */
export const whenOf = (s) => `יום ${DAYS_HE[T.dayOfWeek(s.date)]} ${+s.date.slice(8, 10)}.${+s.date.slice(5, 7)} בשעה ${s.time}`;
export const dayOf = (d) => `${+d.slice(8, 10)}.${+d.slice(5, 7)}.${d.slice(2, 4)}`;

/** The `notifications` doc for a WhatsApp template. The first parameter of every template is her first name. */
export const message = (template, uid, m, params, extra = {}) => ({
  type: template, template, uid, phone: m.phone, params: [String(m.name || '').trim().split(/\s+/)[0], ...params.map(String)],
  ...extra, createdAt: Date.now(), status: 'pending',
});

const SENT = {
  welcome: () => 'ברוכה הבאה, החשבון באתר נפתח',
  class_booked: ([c, w]) => `אישור הרשמה לשיעור ${c}, ${w}`,
  booking_cancelled: ([c, w, e]) => `ההרשמה לשיעור ${c}, ${w} בוטלה. הכניסה: ${e}`,
  waitlist_joined: ([c, w]) => `כניסה לרשימת ההמתנה לשיעור ${c}, ${w}`,
  waitlist_promoted: ([c, w]) => `התפנה מקום, ונרשמה מרשימת ההמתנה לשיעור ${c}, ${w}`,
  class_called_off: ([c, w]) => `הסטודיו ביטל את השיעור ${c}, ${w}`,
  class_time_changed: ([c, w]) => `השתנתה השעה של שיעור שנרשמה אליו. המועד החדש: ${c}, ${w}`,
  class_reminder: ([c, w]) => `תזכורת לשיעור ${c}, ${w}`,
  purchase_received: ([p, sum, until]) => `אישור רכישה: ${p}, ${sum} ₪, בתוקף עד ${until}`,
};
/** What a sent notification told the customer, in short and without her name, for the assistant. '' if it isn't a customer's message. */
export const summary = (n) => (n.uid && SENT[n.template]?.((n.params || []).slice(1))) || '';

/** Queues a reminder for everyone booked for tomorrow. Someone who registered in the last 3 hours just got a
 *  confirmation, so she is skipped. One doc per booking, so running twice sends once. Returns how many were queued. */
export async function queueReminders(db, now = Date.now()) {
  const date = T.addDays(T.studioToday(now), 1);
  const list = (await db.collection('bookings').where('date', '==', date).where('status', '==', 'booked').get()).docs
    .filter((d) => Math.max(d.data().createdAt || 0, d.data().promotedAt || 0) < now - 3 * 3600e3);
  const n = await Promise.all(list.map(async (d) => {
    const b = d.data();
    // The session has the current name and time; the booking keeps those from when she registered.
    const [ses, mem] = await Promise.all([db.doc(`sessions/${b.sessionId}`).get(), db.doc(`members/${b.uid}`).get()]);
    if (!ses.exists || ses.data().cancelled || !mem.exists || !mem.data().phone) return 0;
    try {
      await db.doc(`notifications/reminder_${d.id}`).create(message('class_reminder', b.uid, mem.data(), [ses.data().name, whenOf(ses.data())], { bookingId: d.id }));
      return 1;
    } catch (e) {
      if (e.code === 6) return 0; // already queued
      console.error('reminder', d.id, e); return 0;
    }
  }));
  return n.reduce((a, b) => a + b, 0);
}
