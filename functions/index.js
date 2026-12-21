import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { setGlobalOptions } from 'firebase-functions/v2';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { provider } from './payments.js';
import { toE164, toLocal } from './phone.js';
import { send as sendSms } from './sms.js';
import * as T from './time.js';

initializeApp();
const db = getFirestore();
export const REGION = 'europe-west1';
setGlobalOptions({ region: REGION, maxInstances: 10 });

const DEFAULTS = { name: 'לילנבלום 8 יוגה', cancelHours: 4, bookDays: 14, trialCredits: 1 };
const fail = (code, msg, details) => { throw new HttpsError(code, msg, details); };
const str = (v, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/* ---------------------------------------------------------------- helpers -- */

function requireUser(req) {
  if (!req.auth) fail('unauthenticated', 'צריך להתחבר');
  return req.auth.uid;
}

async function requireAdmin(req) {
  requireUser(req);
  const phone = req.auth.token.phone_number;
  if (!phone || !(await db.doc(`admins/${phone}`).get()).exists) fail('permission-denied', 'אין הרשאת ניהול');
}

async function settings(tx) {
  const ref = db.doc('settings/studio');
  const s = tx ? await tx.get(ref) : await ref.get();
  return { ...DEFAULTS, ...(s.exists ? s.data() : {}) };
}

/** 'monthly' | 'credit' | null: what a member can pay for a class on this date with. */
export function entitlement(m, date) {
  if (!m) return null;
  if (m.unlimitedUntil && m.unlimitedUntil >= date) return 'monthly';
  if ((m.credits || 0) > 0 && (!m.creditsExpire || m.creditsExpire >= date)) return 'credit';
  return null;
}

function newSession(c, classId, date) {
  return {
    date, classId, name: c.name, time: c.time, dur: c.dur, teacher: c.teacher, room: c.room || '',
    cap: c.cap, startAt: T.studioEpoch(date, c.time), count: 0, waitCount: 0, cancelled: false,
  };
}

const sessionId = (date, classId) => `${date}_${classId}`;

/* ---------------------------------------------------------------- booking -- */

async function bookFor(uid, { classId, date }, { admin = false, free = false } = {}) {
  if (!T.isDate(date) || typeof classId !== 'string' || !/^[\w-]{1,60}$/.test(classId)) fail('invalid-argument', 'פרטי שיעור לא תקינים');
  const sid = sessionId(date, classId);
  const sesRef = db.doc(`sessions/${sid}`), memRef = db.doc(`members/${uid}`), bkRef = db.doc(`bookings/${sid}_${uid}`);

  return db.runTransaction(async (tx) => {
    const [cls, ses, mem, bk, st] = await Promise.all([
      tx.get(db.doc(`classes/${classId}`)), tx.get(sesRef), tx.get(memRef), tx.get(bkRef), settings(tx),
    ]);
    if (!cls.exists || cls.data().active === false) fail('not-found', 'השיעור לא נמצא');
    const c = cls.data();
    if (T.dayOfWeek(date) !== c.day) fail('invalid-argument', 'השיעור לא מתקיים ביום הזה');
    const s = ses.exists ? { ...ses.data() } : newSession(c, classId, date);
    if (s.cancelled) fail('failed-precondition', 'השיעור הזה בוטל');
    const now = Date.now();
    if (!admin) {
      if (s.startAt <= now) fail('failed-precondition', 'השיעור כבר התחיל');
      if (date > T.addDays(T.studioToday(now), st.bookDays)) fail('failed-precondition', `אפשר להירשם עד ${st.bookDays} ימים מראש`);
    }
    if (bk.exists && ['booked', 'wait'].includes(bk.data().status)) fail('already-exists', 'כבר רשומה לשיעור הזה');
    if (!mem.exists || !mem.data().name) fail('failed-precondition', 'צריך להשלים שם לפני הרשמה');
    const m = mem.data();
    const ent = free ? 'free' : entitlement(m, date);
    if (!ent) fail('failed-precondition', 'אין כניסות בתוקף. אפשר לקנות כרטיסייה או מנוי.', { needsPlan: true });

    const base = {
      uid, sessionId: sid, classId, date, time: c.time, className: c.name, memberName: m.name,
      attended: false, createdAt: now, bookedBy: admin ? 'admin' : 'member',
    };
    if (s.count >= s.cap) {
      s.waitCount += 1;
      tx.set(sesRef, s);
      tx.set(bkRef, { ...base, status: 'wait', paidWith: null });
      return { status: 'wait', position: s.waitCount, credits: m.credits || 0 };
    }
    s.count += 1;
    if (ent === 'credit') tx.update(memRef, { credits: FieldValue.increment(-1) });
    tx.set(sesRef, s);
    tx.set(bkRef, { ...base, status: 'booked', paidWith: ent });
    // Her balance after this booking: the page shows it at once instead of waiting for (possibly stale) reads.
    return { status: 'booked', credits: (m.credits || 0) - (ent === 'credit' ? 1 : 0) };
  });
}

async function cancelBooking(bookingId, { actor, admin = false, acceptLate = false, refund } = {}) {
  if (typeof bookingId !== 'string' || !/^[\w-]{1,200}$/.test(bookingId)) fail('invalid-argument', 'הזמנה לא תקינה');
  const bkRef = db.doc(`bookings/${bookingId}`);

  return db.runTransaction(async (tx) => {
    const bk = await tx.get(bkRef);
    if (!bk.exists) fail('not-found', 'ההרשמה לא נמצאה');
    const b = bk.data();
    if (!admin && b.uid !== actor) fail('permission-denied', 'זו לא ההרשמה שלך');
    // Already cancelled (a second tap, or a screen that hadn't caught up yet): nothing left to do,
    // so report success instead of an error.
    if (!['booked', 'wait'].includes(b.status)) return { refunded: false, late: false, promoted: null, already: true };
    const sesRef = db.doc(`sessions/${b.sessionId}`);
    const [ses, st, own] = await Promise.all([tx.get(sesRef), settings(tx), tx.get(db.doc(`members/${b.uid}`))]);
    const s = ses.data();
    const ownCredits = own.exists ? own.data().credits || 0 : 0;
    const now = Date.now();

    if (b.status === 'wait') {
      tx.update(sesRef, { waitCount: FieldValue.increment(-1) });
      tx.update(bkRef, { status: 'cancelled', cancelledAt: now, wasWaiting: true });
      return { refunded: false, late: false, promoted: null, credits: ownCredits };
    }

    if (!admin && s.startAt <= now) fail('failed-precondition', 'השיעור כבר התחיל, אי אפשר לבטל');
    // Someone moved in from the waitlist after the late window opened didn't pick that timing,
    // so her cancellation is never treated as late.
    const lateStart = s.startAt - st.cancelHours * 3600e3;
    const late = !admin && now > lateStart && !(b.promotedAt && b.promotedAt >= lateStart);
    if (late && b.paidWith === 'credit' && !acceptLate) {
      fail('failed-precondition', `ביטול פחות מ-${st.cancelHours} שעות לפני השיעור לא מחזיר את הכניסה`, { late: true, cancelHours: st.cancelHours });
    }
    const giveBack = b.paidWith === 'credit' && (admin ? refund !== false : !late);

    // Waitlist promotion: first in line who can still pay for the class.
    const waitQ = await tx.get(db.collection('bookings').where('sessionId', '==', b.sessionId)
      .where('status', '==', 'wait').orderBy('createdAt').limit(10));
    const mems = await Promise.all(waitQ.docs.map((d) => tx.get(db.doc(`members/${d.data().uid}`))));

    tx.update(bkRef, { status: 'cancelled', cancelledAt: now, late, refunded: giveBack, cancelledBy: admin ? 'admin' : 'member' });
    if (giveBack) tx.update(db.doc(`members/${b.uid}`), { credits: FieldValue.increment(1) });

    let promoted = null;
    if (s.startAt > now) {
      for (let i = 0; i < waitQ.docs.length; i++) {
        const ent = entitlement(mems[i].exists ? mems[i].data() : null, s.date);
        if (!ent) continue;
        const w = waitQ.docs[i];
        tx.update(w.ref, { status: 'booked', paidWith: ent, promotedAt: now });
        if (ent === 'credit') tx.update(mems[i].ref, { credits: FieldValue.increment(-1) });
        promoted = w.data().memberName;
        const phone = mems[i].data().phone;
        if (phone) {
          const when = `יום ${DAYS_HE[T.dayOfWeek(s.date)]} ${+s.date.slice(8, 10)}.${+s.date.slice(5, 7)} ב-${s.time}`;
          tx.set(db.collection('notifications').doc(), {
            type: 'waitlist-promoted', uid: w.data().uid, phone, bookingId: w.id, createdAt: now, status: 'pending',
            text: `${st.name}: התפנה מקום! נרשמת מרשימת ההמתנה ל${s.name}, ${when}. אם לא תוכלי להגיע אפשר לבטל באתר: ${PUBLIC_HOST()}`,
          });
        }
        break;
      }
    }
    tx.update(sesRef, promoted ? { waitCount: FieldValue.increment(-1) } : { count: FieldValue.increment(-1) });
    return { refunded: giveBack, late, promoted, credits: ownCredits + (giveBack ? 1 : 0) };
  });
}

const DAYS_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
const PUBLIC_HOST = () => (process.env.PUBLIC_URL || '').replace(/^https?:\/\//, '').replace(/\/$/, '');

/** Sends the SMS for each notification doc and records the outcome on it. */
export const sendNotification = onDocumentCreated('notifications/{id}', async (event) => {
  const n = event.data?.data();
  if (!n || n.status !== 'pending') return;
  const r = await sendSms(n.phone, n.text);
  await event.data.ref.update(r.ok ? { status: 'sent', sentAt: Date.now(), providerId: r.id || null }
    : r.skipped ? { status: 'skipped' } : { status: 'failed', error: r.error || 'unknown' });
  if (!r.ok && !r.skipped) console.error('SMS failed', event.params.id, r.error);
});

/**
 * GET /api/ics?d=YYYY-MM-DD&c=classId → a calendar event for that class occurrence, with a
 * reminder an hour before. Only public class details, so it needs no sign-in, and a plain
 * link works in every browser (including in-app ones that can't open generated files).
 */
export const ics = onRequest(async (req, res) => {
  const date = String(req.query.d || ''), classId = String(req.query.c || '');
  if (!T.isDate(date) || !/^[\w-]{1,100}$/.test(classId)) { res.status(400).send('bad request'); return; }
  const [cls, ses, st] = await Promise.all([db.doc(`classes/${classId}`).get(), db.doc(`sessions/${sessionId(date, classId)}`).get(), settings()]);
  if (!cls.exists) { res.status(404).send('not found'); return; }
  const s = ses.exists ? ses.data() : newSession(cls.data(), classId, date);
  const start = s.startAt || T.studioEpoch(date, s.time), end = start + (s.dur || 60) * 60e3;
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (v) => String(v || '').replace(/[\\;,]/g, (m) => '\\' + m).replace(/\r?\n/g, '\\n');
  const url = process.env.PUBLIC_URL || '';
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//lili8yoga//booking//HE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${date}-${classId}@${PUBLIC_HOST() || 'yoga'}`, `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(`${s.name} · ${st.name}`)}`,
    `DESCRIPTION:${esc([s.teacher && `מורה: ${s.teacher}`, s.room, url && `ביטול או שינוי: ${url}`].filter(Boolean).join('\n'))}`,
    st.address ? `LOCATION:${esc(st.address)}` : null, url ? `URL:${url}` : null,
    s.cancelled ? 'STATUS:CANCELLED' : 'STATUS:CONFIRMED',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(s.name)}`, 'TRIGGER:-PT1H', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean);
  res.set('Content-Type', 'text/calendar; charset=utf-8');
  res.set('Content-Disposition', `inline; filename="yoga-${date}.ics"`);
  res.set('Cache-Control', 'public, max-age=300');
  // RFC 5545: lines over 75 bytes are folded; never split inside a UTF-8 character.
  const fold = (line) => {
    const out = []; let cur = '', bytes = 0;
    for (const ch of line) {
      const n = Buffer.byteLength(ch);
      if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
      cur += ch; bytes += n;
    }
    out.push(cur);
    return out.join('\r\n ');
  };
  res.send(lines.map(fold).join('\r\n') + '\r\n');
});

/* ------------------------------------------------------- member callables -- */

export const saveProfile = onCall(async (req) => {
  const uid = requireUser(req);
  const name = str(req.data?.name, 60);
  const email = str(req.data?.email, 120);
  if (name.split(/\s+/).length < 2) fail('invalid-argument', 'צריך שם פרטי ושם משפחה');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('invalid-argument', 'כתובת המייל לא תקינה');
  const phone = req.auth.token.phone_number || '';
  const ref = db.doc(`members/${uid}`);
  const st = await settings();
  return db.runTransaction(async (tx) => {
    const m = await tx.get(ref);
    if (m.exists) {
      tx.update(ref, { name, email });
      return { created: false };
    }
    const trial = Math.max(0, Number(st.trialCredits) || 0);
    tx.set(ref, {
      name, email, phone, credits: trial, creditsExpire: trial ? T.addDays(T.studioToday(), 30) : null,
      unlimitedUntil: null, trialGiven: trial > 0, createdAt: Date.now(),
    });
    return { created: true, trialCredits: trial };
  });
});

export const book = onCall(async (req) => bookFor(requireUser(req), req.data || {}));

export const cancel = onCall(async (req) => {
  const uid = requireUser(req);
  return cancelBooking(req.data?.bookingId, { actor: uid, acceptLate: req.data?.acceptLate === true });
});

/* -------------------------------------------------------- admin callables -- */

export const adminBook = onCall(async (req) => {
  await requireAdmin(req);
  const { uid, classId, date, free } = req.data || {};
  if (typeof uid !== 'string') fail('invalid-argument', 'חסרה מתאמנת');
  return bookFor(uid, { classId, date }, { admin: true, free: free === true });
});

export const adminCancel = onCall(async (req) => {
  await requireAdmin(req);
  return cancelBooking(req.data?.bookingId, { admin: true, refund: req.data?.refund !== false });
});

/** Cancel one occurrence (holiday, sick teacher): everyone booked gets their entry back. */
export const adminCancelSession = onCall(async (req) => {
  await requireAdmin(req);
  const { classId, date } = req.data || {};
  if (!T.isDate(date) || typeof classId !== 'string') fail('invalid-argument', 'פרטי שיעור לא תקינים');
  const sid = sessionId(date, classId);
  const cls = await db.doc(`classes/${classId}`).get();
  if (!cls.exists) fail('not-found', 'השיעור לא נמצא');
  return db.runTransaction(async (tx) => {
    const sesRef = db.doc(`sessions/${sid}`);
    const ses = await tx.get(sesRef);
    const list = await tx.get(db.collection('bookings').where('sessionId', '==', sid).where('status', 'in', ['booked', 'wait']));
    const now = Date.now();
    let refunded = 0;
    for (const d of list.docs) {
      const b = d.data();
      const back = b.status === 'booked' && b.paidWith === 'credit';
      if (back) { tx.update(db.doc(`members/${b.uid}`), { credits: FieldValue.increment(1) }); refunded++; }
      tx.update(d.ref, { status: 'cancelled', cancelledAt: now, refunded: back, cancelledBy: 'session' });
    }
    const s = ses.exists ? ses.data() : newSession(cls.data(), classId, date);
    tx.set(sesRef, { ...s, cancelled: true, count: 0, waitCount: 0 });
    return { affected: list.size, refunded };
  });
});

/** Seats opened up (capacity raised): move people in from the waitlist, in order, while they can pay.
 *  All reads first (transaction rule), then writes. Returns the names promoted. */
async function fillFromWaitlist(tx, sid, s, slots, st, now) {
  if (slots <= 0 || !s.waitCount || s.startAt <= now) return { names: [], writes: () => {} };
  const waitQ = await tx.get(db.collection('bookings').where('sessionId', '==', sid)
    .where('status', '==', 'wait').orderBy('createdAt').limit(20));
  const mems = await Promise.all(waitQ.docs.map((d) => tx.get(db.doc(`members/${d.data().uid}`))));
  const picks = [];
  for (let i = 0; i < waitQ.docs.length && picks.length < slots; i++) {
    const ent = entitlement(mems[i].exists ? mems[i].data() : null, s.date);
    if (ent) picks.push({ w: waitQ.docs[i], m: mems[i], ent });
  }
  return {
    names: picks.map((p) => p.w.data().memberName),
    writes: () => {
      for (const { w, m, ent } of picks) {
        tx.update(w.ref, { status: 'booked', paidWith: ent, promotedAt: now });
        if (ent === 'credit') tx.update(m.ref, { credits: FieldValue.increment(-1) });
        const phone = m.data().phone;
        if (phone) {
          const when = `יום ${DAYS_HE[T.dayOfWeek(s.date)]} ${+s.date.slice(8, 10)}.${+s.date.slice(5, 7)} ב-${s.time}`;
          tx.set(db.collection('notifications').doc(), {
            type: 'waitlist-promoted', uid: w.data().uid, phone, bookingId: w.id, createdAt: now, status: 'pending',
            text: `${st.name}: התפנה מקום! נרשמת מרשימת ההמתנה ל${s.name}, ${when}. אם לא תוכלי להגיע אפשר לבטל באתר: ${PUBLIC_HOST()}`,
          });
        }
      }
    },
  };
}

const capOf = (v) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < 1 || n > 200) fail('invalid-argument', 'מספר המקומות צריך להיות בין 1 ל-200'); return n; };

/** Change one date's seats/teacher. Creates the date if nobody booked it yet; raising seats pulls
 *  people in from the waitlist; seats can't go below the number already booked. */
export const adminEditSession = onCall(async (req) => {
  await requireAdmin(req);
  const { classId, date } = req.data || {};
  if (!T.isDate(date) || typeof classId !== 'string') fail('invalid-argument', 'פרטי שיעור לא תקינים');
  const cap = capOf(req.data?.cap), teacher = str(req.data?.teacher ?? '', 60);
  const cls = await db.doc(`classes/${classId}`).get();
  if (!cls.exists) fail('not-found', 'השיעור לא נמצא');
  const sid = sessionId(date, classId), sesRef = db.doc(`sessions/${sid}`);
  return db.runTransaction(async (tx) => {
    const [ses, st] = await Promise.all([tx.get(sesRef), settings(tx)]);
    const s = ses.exists ? ses.data() : newSession(cls.data(), classId, date);
    if (s.cancelled) fail('failed-precondition', 'השיעור בתאריך הזה בוטל');
    if (cap < s.count) fail('failed-precondition', `כבר רשומות ${s.count}. אי אפשר להוריד את מספר המקומות מתחת לזה; אפשר לבטל הרשמות קודם.`);
    const now = Date.now();
    const fill = await fillFromWaitlist(tx, sid, s, cap - s.count, st, now);
    fill.writes();
    const n = fill.names.length;
    tx.set(sesRef, { ...s, cap, teacher: teacher || s.teacher, count: s.count + n, waitCount: s.waitCount - n });
    return { cap, promoted: fill.names };
  });
});

/** Save the weekly class, and carry the change to upcoming dates that already have bookings
 *  (those keep their own copy). Seats there never drop below who's booked; added seats fill
 *  from the waitlist. */
export const adminEditClass = onCall(async (req) => {
  await requireAdmin(req);
  const { classId } = req.data || {};
  if (typeof classId !== 'string' || !/^[\w-]{1,100}$/.test(classId)) fail('invalid-argument', 'שיעור לא תקין');
  const d = req.data?.data || {};
  const name = str(d.name, 80), time = String(d.time || '');
  if (!name || !/^\d{2}:\d{2}$/.test(time)) fail('invalid-argument', 'צריך שם ושעה תקינה');
  const dur = Math.min(240, Math.max(15, Math.round(Number(d.dur) || 60)));
  const upd = {
    name, time, dur, cap: capOf(d.cap), teacher: str(d.teacher ?? '', 60), room: str(d.room ?? '', 60),
    style: ['vinyasa', 'hatha', 'yin', 'restorative', 'other', ''].includes(d.style) ? d.style : '',
    level: str(d.level ?? '', 40), desc: str(d.desc ?? '', 400),
  };
  const clsRef = db.doc(`classes/${classId}`);
  if (!(await clsRef.get()).exists) fail('not-found', 'השיעור לא נמצא');
  await clsRef.update(upd);

  const now = Date.now();
  const future = await db.collection('sessions').where('classId', '==', classId).where('date', '>=', T.studioToday(now)).get();
  let updated = 0, kept = 0; const promoted = [];
  for (const f of future.docs) {
    if (f.data().cancelled || f.data().startAt <= now) continue;
    await db.runTransaction(async (tx) => {
      const [ses, st] = await Promise.all([tx.get(f.ref), settings(tx)]);
      const s = ses.data();
      if (s.cancelled || s.startAt <= now) return;
      const cap = Math.max(upd.cap, s.count);
      if (cap > upd.cap) kept++;
      const fill = await fillFromWaitlist(tx, f.id, s, cap - s.count, st, now);
      fill.writes();
      const n = fill.names.length;
      promoted.push(...fill.names);
      tx.update(f.ref, {
        name, time, dur, teacher: upd.teacher, room: upd.room, cap, startAt: T.studioEpoch(s.date, time),
        count: s.count + n, waitCount: s.waitCount - n,
      });
      updated++;
    });
  }
  return { updated, kept, promoted };
});

export const adminAddMember = onCall(async (req) => {
  await requireAdmin(req);
  const name = str(req.data?.name, 60);
  const phone = toE164(req.data?.phone);
  if (name.split(/\s+/).length < 2) fail('invalid-argument', 'צריך שם פרטי ושם משפחה');
  if (!phone) fail('invalid-argument', 'מספר נייד לא תקין');
  const auth = getAuth();
  let user;
  try { user = await auth.getUserByPhoneNumber(phone); } catch { user = await auth.createUser({ phoneNumber: phone, displayName: name }); }
  const ref = db.doc(`members/${user.uid}`);
  const m = await ref.get();
  if (m.exists) return { uid: user.uid, existed: true };
  await ref.set({ name, email: '', phone, credits: 0, creditsExpire: null, unlimitedUntil: null, trialGiven: true, createdAt: Date.now() });
  return { uid: user.uid, existed: false };
});

/* --------------------------------------------------------------- payments -- */

/** Adds a product's entries or membership days to a member document (inside a transaction). */
function applyProduct(tx, memRef, m, product) {
  const today = T.studioToday();
  if (product.type === 'monthly') {
    const from = m.unlimitedUntil && m.unlimitedUntil >= today ? T.addDays(m.unlimitedUntil, 1) : today;
    tx.update(memRef, { unlimitedUntil: T.addDays(from, product.validDays - 1) });
  } else {
    const exp = T.addDays(today, product.validDays);
    tx.update(memRef, {
      credits: FieldValue.increment(product.credits),
      creditsExpire: m.creditsExpire && m.creditsExpire > exp ? m.creditsExpire : exp,
    });
  }
}

function productSnapshot(p) {
  return { name: p.name, price: p.price, credits: p.credits || 0, validDays: p.validDays, type: p.type };
}

/** Studio desk sale (cash, Bit to the owner, etc.): records a paid order and applies it. */
export const adminGrant = onCall(async (req) => {
  await requireAdmin(req);
  const { uid, productId, method } = req.data || {};
  if (typeof uid !== 'string' || typeof productId !== 'string') fail('invalid-argument', 'חסרים פרטים');
  const pSnap = await db.doc(`products/${productId}`).get();
  if (!pSnap.exists) fail('not-found', 'המוצר לא נמצא');
  const p = pSnap.data();
  const memRef = db.doc(`members/${uid}`);
  const orderRef = db.collection('orders').doc();
  await db.runTransaction(async (tx) => {
    const m = await tx.get(memRef);
    if (!m.exists) fail('not-found', 'המתאמנת לא נמצאה');
    applyProduct(tx, memRef, m.data(), p);
    tx.set(orderRef, {
      uid, memberName: m.data().name, productId, product: productSnapshot(p), sum: p.price, status: 'paid',
      provider: 'manual', method: str(method, 30) || 'בקופה', createdAt: Date.now(), paidAt: Date.now(), by: req.auth.token.phone_number,
    });
  });
  return { orderId: orderRef.id };
});

const sha = (s) => createHash('sha256').update(s).digest('hex');

export const createCheckout = onCall(async (req) => {
  const uid = requireUser(req);
  const productId = req.data?.productId;
  if (typeof productId !== 'string' || !/^[\w-]{1,60}$/.test(productId)) fail('invalid-argument', 'מוצר לא תקין');
  const [pSnap, mSnap] = await Promise.all([db.doc(`products/${productId}`).get(), db.doc(`members/${uid}`).get()]);
  if (!pSnap.exists || pSnap.data().active === false) fail('not-found', 'המוצר לא זמין');
  if (!mSnap.exists || !mSnap.data().name) fail('failed-precondition', 'צריך להשלים שם לפני רכישה');
  const p = pSnap.data(), m = mSnap.data();
  if (!(p.price > 0)) fail('failed-precondition', 'למוצר אין מחיר');
  const st = await settings();
  // Until online payments are switched on for everyone, admins can buy, to test the payment flow on the live site.
  const phone = req.auth.token.phone_number;
  const tester = st.onlinePayments !== true && !!phone && (await db.doc(`admins/${phone}`).get()).exists;
  if (!provider() || (st.onlinePayments !== true && !tester)) fail('failed-precondition', 'רכישה באתר עוד לא פעילה. אפשר לרכוש בסטודיו.');
  // Grow requires a first and last name, and an Israeli mobile number.
  if (String(m.name).trim().split(/\s+/).length < 2) fail('failed-precondition', 'לחשבונית צריך שם מלא: שם פרטי ושם משפחה. אפשר לעדכן באזור האישי.', { needsFullName: true });
  if (provider().name === 'grow' && !/^05\d{8}$/.test(toLocal(m.phone))) fail('failed-precondition', 'רכישה באתר אפשרית רק עם מספר נייד ישראלי. אפשר לרכוש בסטודיו.');

  const key = randomBytes(24).toString('hex');
  const orderRef = db.collection('orders').doc();
  const order = {
    uid, memberName: m.name, productId, product: productSnapshot(p), sum: p.price, status: 'pending',
    provider: provider().name, keyHash: sha(key), createdAt: Date.now(),
    // Sandbox / local mock: shown as "בדיקה" in the admin and left out of the income figures.
    test: provider().name === 'mock' || String(process.env.GROW_BASE_URL || '').includes('sandbox'),
  };
  await orderRef.set(order);

  const site = process.env.PUBLIC_URL || 'http://localhost:5173';
  const notifyBase = process.env.NOTIFY_URL || `${site}/api/paymentNotify`;
  try {
    const res = await provider().create({
      order: { id: orderRef.id, key, sum: p.price, productName: p.name },
      product: p, member: m,
      notifyUrl: `${notifyBase}?order=${orderRef.id}&key=${key}`,
      successUrl: `${site}/?paid=${orderRef.id}`,
      cancelUrl: `${site}/?cancelled=${orderRef.id}`,
    });
    await orderRef.update({ processId: res.processId, processToken: res.processToken || '' });
    return { url: res.url || '', authCode: res.authCode || '', env: res.env || '', orderId: orderRef.id };
  } catch (e) {
    console.error('createCheckout', e);
    await orderRef.update({ status: 'failed', error: String(e.message).slice(0, 300) });
    fail('unavailable', 'לא הצלחנו לפתוח את דף התשלום. נסי שוב בעוד רגע.');
  }
});

/** What the admin's payments list shows: how she paid and the card company's approval number. */
const PAY_METHODS = { 1: 'אשראי', 5: 'PayBox', 6: 'ביט', 13: 'Apple Pay', 14: 'Google Pay', 15: 'העברה בנקאית' };
const payDetails = (r = {}) => ({
  payMethod: PAY_METHODS[Number(r.transactionTypeId)] || '', asmachta: str(String(r.asmachta ?? ''), 20), cardSuffix: str(String(r.cardSuffix ?? ''), 4),
});

/** Server-to-server notification from the payment provider. Idempotent. */
export const paymentNotify = onRequest(async (req, res) => {
  if (req.method !== 'POST') { res.status(405).send('method'); return; }
  // Anything we can't match to an order (Grow's URL test, a forged call) gets 200 and changes nothing:
  // Grow's review expects 200 for server updates, and a non-200 only makes it retry.
  const ignore = (why) => { console.warn('paymentNotify ignored:', why); res.status(200).send('ok'); };
  const orderId = String(req.query.order || ''), key = String(req.query.key || '');
  if (!/^[\w-]{1,60}$/.test(orderId) || !/^[a-f0-9]{48}$/.test(key)) { ignore('no order/key'); return; }
  const orderRef = db.doc(`orders/${orderId}`);
  const snap = await orderRef.get();
  if (!snap.exists) { ignore('unknown order ' + orderId); return; }
  const o = snap.data();
  const a = Buffer.from(sha(key)), b = Buffer.from(o.keyHash || '');
  if (a.length !== b.length || !timingSafeEqual(a, b)) { ignore('bad key for ' + orderId); return; }

  const pv = provider();
  if (!pv) { res.status(503).send('payments off'); return; }
  const n = await pv.parseNotify(req);
  if (!n.paid) {
    await orderRef.update({ lastNotify: Date.now(), notifyStatus: 'not-paid' });
    res.status(200).send('ok'); return;
  }
  if (o.processId && n.processId && o.processId !== n.processId) { console.error('processId mismatch', orderId); res.status(409).send('process'); return; }
  if (Math.round(n.sum * 100) !== Math.round(o.sum * 100)) { console.error('sum mismatch', orderId, n.sum, o.sum); res.status(409).send('sum'); return; }

  let applied = false;
  await db.runTransaction(async (tx) => {
    const cur = await tx.get(orderRef);
    if (cur.data().status === 'paid') return;
    const memRef = db.doc(`members/${o.uid}`);
    const m = await tx.get(memRef);
    if (!m.exists) throw new Error('member missing for paid order ' + orderId);
    applyProduct(tx, memRef, m.data(), o.product);
    tx.update(orderRef, { status: 'paid', paidAt: Date.now(), transactionId: n.transactionId || '', ...payDetails(n.raw) });
    applied = true;
  });
  if (applied) {
    try { await pv.approve(n.raw); } catch (e) { console.warn('approve failed', e); }
  }
  res.status(200).send('ok');
});
