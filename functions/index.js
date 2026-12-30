import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { setGlobalOptions } from 'firebase-functions/v2';
import { defineSecret } from 'firebase-functions/params';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { provider } from './payments.js';
import { toE164, toLocal } from './phone.js';
import { send as sendSms } from './sms.js';
import { sendTemplate, sendText } from './whatsapp.js';
import { genderOf } from './gender.js';
import { countPunches } from './loyalty.js';
import { message, templateFor, queueReminders, wants, whenOf, dayOf } from './messages.js';
import { saveIncoming, answer } from './assistant.js';
import * as T from './time.js';

initializeApp();
const db = getFirestore();
export const REGION = 'europe-west1';
setGlobalOptions({ region: REGION, maxInstances: 10 });

const D360_API_KEY = defineSecret('D360_API_KEY');
const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const WA_WEBHOOK_TOKEN = defineSecret('WA_WEBHOOK_TOKEN');

const DEFAULTS = { name: 'לילינבלום 8 יוגה', cancelHours: 4, bookDays: 14, trialCredits: 1 };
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

/** Regulars may book without an entry, down to -max; the next card they buy covers it. Only through the WhatsApp assistant (Gilad, 2026-12-25).
 *  after = past classes that make a regular (1 to 200), max = entries she may owe (0 to 20; 0 = no debt at all). Both in the admin settings. */
export function debtRules(st) {
  const num = (v, or, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : or);
  return { after: num(st?.debtAfter, 10, 1, 200), max: num(st?.debtMax, 5, 0, 20) };
}
/** Her entries today, or what she owes (negative). Entries that expired are worth nothing. */
const owes = (m) => ((m.credits || 0) > 0 && !(m.creditsExpire && m.creditsExpire < T.studioToday()) ? m.credits : Math.min(0, m.credits || 0));
/** A regular: registered to at least `after` classes that already took place, cancelled ones not counted. Inside a transaction, before its writes. */
async function isRegular(tx, uid, now, after) {
  const past = await tx.get(db.collection('bookings').where('uid', '==', uid).where('date', '<=', T.studioToday(now)));
  return past.docs.filter((d) => { const b = d.data(); return b.status === 'booked' && T.studioEpoch(b.date, b.time) <= now; }).length >= after;
}

function newSession(c, classId, date) {
  return {
    date, classId, name: c.name, time: c.time, dur: c.dur, teacher: c.teacher, room: c.room || '',
    cap: c.cap, startAt: T.studioEpoch(date, c.time), count: 0, waitCount: 0, cancelled: false,
  };
}

const sessionId = (date, classId) => `${date}_${classId}`;

/* ---------------------------------------------------------------- booking -- */

/** assistant: asked for on WhatsApp. Its answer is the confirmation, so no automatic message; and a full class is refused unless she asked for the waitlist. */
async function bookFor(uid, { classId, date }, { admin = false, free = false, assistant = false, waitlist = !assistant, onDebt = false } = {}) {
  if (!T.isDate(date) || typeof classId !== 'string' || !/^[\w-]{1,60}$/.test(classId)) fail('invalid-argument', 'פרטי שיעור לא תקינים');
  const sid = sessionId(date, classId);
  const sesRef = db.doc(`sessions/${sid}`), memRef = db.doc(`members/${uid}`), bkRef = db.doc(`bookings/${sid}_${uid}`);

  return db.runTransaction(async (tx) => {
    const [cls, ses, mem, bk, st] = await Promise.all([
      tx.get(db.doc(`classes/${classId}`)), tx.get(sesRef), tx.get(memRef), tx.get(bkRef), settings(tx),
    ]);
    if (!cls.exists || cls.data().active === false) fail('not-found', 'השיעור לא נמצא');
    const c = cls.data();
    // A one-time class (date set) happens only on its date; a weekly one on its weekday.
    if (T.dayOfWeek(date) !== c.day || (c.date && c.date !== date)) fail('invalid-argument', 'השיעור לא מתקיים ביום הזה');
    const s = ses.exists ? { ...ses.data() } : newSession(c, classId, date);
    if (s.cancelled) fail('failed-precondition', 'השיעור הזה בוטל');
    const now = Date.now();
    if (!admin) {
      if (s.startAt <= now) fail('failed-precondition', 'השיעור כבר התחיל');
      if (date > T.addDays(T.studioToday(now), st.bookDays)) fail('failed-precondition', `אפשר להירשם עד ${st.bookDays} ימים מראש`);
    }
    if (bk.exists && ['booked', 'wait'].includes(bk.data().status)) fail('already-exists', 'כבר יש הרשמה לשיעור הזה');
    if (!mem.exists || !mem.data().name) fail('failed-precondition', 'צריך להשלים שם לפני הרשמה');
    const m = mem.data();
    let ent = free ? 'free' : entitlement(m, date), debt = false;
    if (!ent && assistant && owes(m) <= 0) {
      if (s.count >= s.cap) fail('failed-precondition', 'השיעור מלא, ולרשימת ההמתנה צריך כניסה בתוקף. אפשר לקנות באתר.');
      const rules = debtRules(st);
      if (rules.max > 0 && await isRegular(tx, uid, now, rules.after)) {
        if (owes(m) <= -rules.max) fail('failed-precondition', `אין כניסות, והחוב כבר הגיע למקסימום שאפשר (${rules.max}). צריך לקנות כרטיסייה באתר.`, { needsPlan: true });
        if (!onDebt) fail('failed-precondition', 'אין כניסות בתוקף', { needsPlan: true, mayOwe: true });
        ent = 'credit'; debt = true;
      }
    }
    if (!ent) fail('failed-precondition', 'אין כניסות בתוקף. אפשר לקנות כרטיסייה או מנוי.', { needsPlan: true });

    const base = {
      uid, sessionId: sid, classId, date, time: c.time, className: c.name, memberName: m.name,
      attended: false, createdAt: now, bookedBy: admin ? 'admin' : assistant ? 'assistant' : 'member',
    };
    const about = assistant ? { name: s.name, when: whenOf(s), lateNow: now > s.startAt - st.cancelHours * 3600e3 } : {};
    if (s.count >= s.cap) {
      if (!waitlist) fail('failed-precondition', 'השיעור מלא', { full: true });
      s.waitCount += 1;
      tx.set(sesRef, s);
      tx.set(bkRef, { ...base, status: 'wait', paidWith: null });
      if (s.startAt > now && !assistant) notify(tx, 'waitlist_joined', uid, m, [s.name, whenOf(s)], { bookingId: bkRef.id });
      return { status: 'wait', position: s.waitCount, credits: m.credits || 0, ...about };
    }
    s.count += 1;
    s.counted = false; // added after the class: countPunches looks at it again
    const after = debt ? owes(m) - 1 : (m.credits || 0) - (ent === 'credit' ? 1 : 0);
    if (ent === 'credit') tx.update(memRef, { credits: debt ? after : FieldValue.increment(-1) });
    tx.set(sesRef, s);
    tx.set(bkRef, { ...base, status: 'booked', paidWith: ent, ...(debt && { debt: true }) });
    if (s.startAt > now && !assistant) notify(tx, 'class_booked', uid, m, [s.name, whenOf(s), st.cancelHours], { bookingId: bkRef.id });
    // Her balance after this booking: the page shows it at once instead of waiting for (possibly stale) reads.
    return { status: 'booked', credits: after, ...about, ...(assistant && { paidWith: ent, debt }) };
  });
}

/** An entry given back after the class was counted: the punch goes too. */
const unpunch = (b) => (b.punched ? { punches: FieldValue.increment(-1) } : {});

async function cancelBooking(bookingId, { actor, admin = false, acceptLate = false, refund, assistant = false } = {}) {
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
    const now = Date.now(), about = assistant ? { name: s.name, when: whenOf(s), paidWith: b.paidWith } : {};

    if (b.status === 'wait') {
      tx.update(sesRef, { waitCount: FieldValue.increment(-1) });
      tx.update(bkRef, { status: 'cancelled', cancelledAt: now, wasWaiting: true });
      return { refunded: false, late: false, promoted: null, credits: ownCredits, ...about, ...(assistant && { waiting: true }) };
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

    tx.update(bkRef, { status: 'cancelled', cancelledAt: now, late, refunded: giveBack, cancelledBy: admin ? 'admin' : assistant ? 'assistant' : 'member' });
    if (giveBack) tx.update(db.doc(`members/${b.uid}`), { credits: FieldValue.increment(1), ...unpunch(b) });
    if (s.startAt > now && own.exists && !assistant) {
      const entry = giveBack ? 'חזרה לכרטיסייה שלך' : b.paidWith !== 'credit' ? 'אין שינוי בחשבון שלך'
        : late ? `לא חזרה, כי הביטול היה פחות מ-${st.cancelHours} שעות לפני השיעור` : 'לא חזרה לכרטיסייה';
      notify(tx, 'booking_cancelled', b.uid, own.data(), [s.name, whenOf(s), entry], { bookingId });
    }

    let promoted = null;
    if (s.startAt > now) {
      for (let i = 0; i < waitQ.docs.length; i++) {
        const ent = entitlement(mems[i].exists ? mems[i].data() : null, s.date);
        if (!ent) continue;
        const w = waitQ.docs[i];
        tx.update(w.ref, { status: 'booked', paidWith: ent, promotedAt: now });
        if (ent === 'credit') tx.update(mems[i].ref, { credits: FieldValue.increment(-1) });
        promoted = w.data().memberName;
        notify(tx, 'waitlist_promoted', w.data().uid, mems[i].data(), [s.name, whenOf(s)], { bookingId: w.id });
        break;
      }
    }
    tx.update(sesRef, promoted ? { waitCount: FieldValue.increment(-1) } : { count: FieldValue.increment(-1) });
    return { refunded: giveBack, late, promoted, credits: ownCredits + (giveBack ? 1 : 0), ...about };
  });
}

/** Queues a WhatsApp message in the same transaction as the action it reports: both happen or neither.
 *  Call it after the transaction's reads. */
function notify(tx, template, uid, m, params, { id, ...extra } = {}) {
  if (!m?.phone) return;
  const col = db.collection('notifications');
  tx.set(id ? col.doc(id) : col.doc(), message(template, uid, m, params, extra));
}

/** Class reminders, at the times chosen in the admin site. (The name is from when there was one, every evening; renaming it means
 *  deleting the live function.) */
export const eveningReminders = onSchedule({ schedule: '*/15 * * * *', timeZone: T.TZ, retryCount: 2 }, async () => {
  console.log('reminders queued:', await queueReminders(db));
});

/** Counts the classes that ended towards the free class. */
export const countClasses = onSchedule({ schedule: '*/15 * * * *', timeZone: T.TZ }, async () => {
  const n = await countPunches(db);
  if (n) console.log('classes counted:', n);
});

/** Sends the message for each notification doc (WhatsApp if it names a template, else SMS) and records the outcome on it. */
export const sendNotification = onDocumentCreated({ document: 'notifications/{id}', secrets: [D360_API_KEY], timeoutSeconds: 180 }, async (event) => {
  const n = event.data?.data();
  if (!n || n.status !== 'pending') return;
  // Her own switches, else the studio's ("התראות וואטסאפ" in both sites). Only an explicit false is off; if they can't be read, the message goes out.
  const [studio, member] = await Promise.all([db.doc('settings/messages'), n.uid && db.doc(`members/${n.uid}`)].map(async (r) => (r ? (await r.get().catch(() => null))?.data() : null)));
  if (!wants(member, studio, n.type)) { await event.data.ref.update({ status: 'off' }); return; }
  const r = n.whatsappText ? await sendText(n.phone, n.whatsappText, D360_API_KEY.value()) : n.template ? await sendTemplate(n.phone, templateFor(n), n.params || [], D360_API_KEY.value()) : await sendSms(n.phone, n.text);
  await event.data.ref.update(r.ok ? { status: 'sent', sentAt: Date.now(), providerId: r.id || null }
    : r.skipped ? { status: 'skipped' } : { status: 'failed', error: r.error || 'unknown' });
  if (!r.ok && !r.skipped) console.error('Message failed', event.params.id, r.error);
  if (!r.ok && n.chatPhone) await db.doc(`chats/${n.chatPhone}`).update({ alertedAt: 0 }); // Shira wasn't told: alert again on the customer's next message
});

/* ----------------------------------------------------- WhatsApp assistant -- */

/** 360dialog posts everything that happens in the studio's WhatsApp here. It wants a 200 within 5 seconds, so this only
 *  stores the messages; answerWhatsApp does the slow part. The header is set together with the webhook address. */
export const whatsappWebhook = onRequest({ secrets: [WA_WEBHOOK_TOKEN] }, async (req, res) => {
  const hash = (v) => createHash('sha256').update(v).digest(), token = WA_WEBHOOK_TOKEN.value().trim();
  if (!token || !timingSafeEqual(hash(req.get('authorization') || ''), hash(`Bearer ${token}`))) { res.status(401).send('no'); return; }
  if (req.method !== 'POST') { res.status(405).send('POST only'); return; }
  try { await saveIncoming(db, req.body); res.status(200).send('ok'); } catch (e) { console.error('whatsapp webhook', e); res.status(500).send('retry'); }
});

/** The only two things the assistant can do, by the same rules as the site. */
const ASSISTANT_MAY = {
  book: (uid, cls, { waitlist, onDebt }) => bookFor(uid, cls, { assistant: true, waitlist, onDebt }),
  cancel: (uid, bookingId, acceptLate) => cancelBooking(bookingId, { actor: uid, acceptLate, assistant: true }),
};

export const answerWhatsApp = onDocumentCreated({ document: 'chats/{phone}/messages/{id}', secrets: [D360_API_KEY, ANTHROPIC_API_KEY], timeoutSeconds: 180, memory: '512MiB' }, async (event) => {
  const m = event.data?.data();
  if (!m || m.from !== 'customer') return;
  const { phone, id } = event.params;
  console.log('assistant:', await answer({ db, auth: getAuth(), phone, id, m, claudeKey: ANTHROPIC_API_KEY.value(), waKey: D360_API_KEY.value(), act: ASSISTANT_MAY }));
});

/* ------------------------------------------------------- member callables -- */

const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

export const saveProfile = onCall(async (req) => {
  const uid = requireUser(req);
  const name = str(req.data?.name, 60);
  const email = str(req.data?.email, 120);
  if (name.split(/\s+/).length < 2) fail('invalid-argument', 'צריך שם פרטי ושם משפחה');
  if (email && !isEmail(email)) fail('invalid-argument', 'כתובת המייל לא תקינה');
  const phone = req.auth.token.phone_number || '';
  const ref = db.doc(`members/${uid}`);
  const st = await settings();
  return db.runTransaction(async (tx) => {
    const m = await tx.get(ref);
    if (m.exists) {
      // Email only when the form sent one (the first-time form asks for the name alone).
      const gender = genderOf({ name, gender: m.data().gender }); // chosen or guessed before: stays
      tx.update(ref, { name, gender, ...(req.data?.email !== undefined && { email }) });
      const d = m.data();
      return { created: false, gender, member: { name, gender, credits: d.credits || 0, creditsExpire: d.creditsExpire || null, unlimitedUntil: d.unlimitedUntil || null } };
    }
    const trial = Math.max(0, Number(st.trialCredits) || 0), gender = genderOf({ name });
    const member = { name, gender, credits: trial, creditsExpire: trial ? T.addDays(T.studioToday(), 30) : null, unlimitedUntil: null };
    tx.set(ref, { ...member, email, phone, trialGiven: trial > 0, createdAt: Date.now() });
    // Welcome on WhatsApp, once per person: the profile is created only once.
    notify(tx, 'welcome', uid, { name, phone, gender }, [], { id: `welcome_${uid}` });
    return { created: true, trialCredits: trial, gender, member };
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
  return cancelSession(classId, date);
});

/** Take a weekly class off the timetable, and cancel its coming dates: before 2026-12-30 those bookings stayed, so people were reminded of a
 *  class that no longer existed and their entries were used. Off first, so nobody can register meanwhile. Safe to repeat. */
export const adminRemoveClass = onCall(async (req) => {
  await requireAdmin(req);
  const { classId } = req.data || {};
  if (typeof classId !== 'string' || !/^[\w-]{1,100}$/.test(classId)) fail('invalid-argument', 'שיעור לא תקין');
  const clsRef = db.doc(`classes/${classId}`);
  if (!(await clsRef.get()).exists) fail('not-found', 'השיעור לא נמצא');
  await clsRef.update({ active: false });
  const now = Date.now();
  const future = await db.collection('sessions').where('classId', '==', classId).where('date', '>=', T.studioToday(now)).get();
  let affected = 0, refunded = 0;
  for (const s of future.docs.map((d) => d.data()).filter((x) => !x.cancelled && x.startAt > now)) {
    const r = await cancelSession(classId, s.date);
    affected += r.affected; refunded += r.refunded;
  }
  return { affected, refunded };
});

function cancelSession(classId, date) {
  const sid = sessionId(date, classId);
  const clsRef = db.doc(`classes/${classId}`);
  return db.runTransaction(async (tx) => {
    const sesRef = db.doc(`sessions/${sid}`);
    const [cls, ses, all] = await Promise.all([tx.get(clsRef), tx.get(sesRef), tx.get(db.collection('bookings').where('sessionId', '==', sid))]);
    if (!cls.exists) fail('not-found', 'השיעור לא נמצא');
    const list = all.docs.filter((d) => ['booked', 'wait'].includes(d.data().status));
    // A one-time class nobody was registered to leaves the timetable. Otherwise it stays, marked cancelled: that mark
    // is how members learn of it (also on a second cancel, when their bookings are already 'cancelled by session').
    const removed = !!cls.data().date && !list.length && !all.docs.some((d) => d.data().cancelledBy === 'session');
    const now = Date.now();
    const mems = await Promise.all(list.map((d) => tx.get(db.doc(`members/${d.data().uid}`))));
    const s = ses.exists ? ses.data() : newSession(cls.data(), classId, date);
    let refunded = 0;
    for (const [i, d] of list.entries()) {
      const b = d.data();
      const back = b.status === 'booked' && b.paidWith === 'credit';
      if (back) { tx.update(db.doc(`members/${b.uid}`), { credits: FieldValue.increment(1), ...unpunch(b) }); refunded++; }
      tx.update(d.ref, { status: 'cancelled', cancelledAt: now, refunded: back, cancelledBy: 'session' });
      if (s.startAt > now) notify(tx, 'class_called_off', b.uid, mems[i].data(), [s.name, whenOf(s)], { bookingId: d.id });
    }
    tx.set(sesRef, { ...s, cancelled: true, count: 0, waitCount: 0 });
    if (removed) tx.update(clsRef, { active: false });
    return { affected: list.length, refunded, removed };
  });
}

/** Seats opened up (capacity raised): move people in from the waitlist, in order, while they can pay.
 *  All reads first (transaction rule), then writes. Returns the names promoted. */
async function fillFromWaitlist(tx, sid, s, slots, now) {
  if (slots <= 0 || !s.waitCount || s.startAt <= now) return { names: [], ids: [], writes: () => {} };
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
    ids: picks.map((p) => p.w.id),
    writes: () => {
      for (const { w, m, ent } of picks) {
        tx.update(w.ref, { status: 'booked', paidWith: ent, promotedAt: now });
        if (ent === 'credit') tx.update(m.ref, { credits: FieldValue.increment(-1) });
        notify(tx, 'waitlist_promoted', w.data().uid, m.data(), [s.name, whenOf(s)], { bookingId: w.id });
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
  const newCap = req.data?.cap === undefined ? null : capOf(req.data.cap), teacher = str(req.data?.teacher ?? '', 60); // left out = unchanged
  const cls = await db.doc(`classes/${classId}`).get();
  if (!cls.exists) fail('not-found', 'השיעור לא נמצא');
  const sid = sessionId(date, classId), sesRef = db.doc(`sessions/${sid}`);
  return db.runTransaction(async (tx) => {
    const ses = await tx.get(sesRef);
    const s = ses.exists ? ses.data() : newSession(cls.data(), classId, date);
    if (s.cancelled) fail('failed-precondition', 'השיעור בתאריך הזה בוטל');
    const cap = newCap ?? s.cap;
    if (cap < s.count) fail('failed-precondition', `כבר רשומות ${s.count}. אי אפשר להוריד את מספר המקומות מתחת לזה; אפשר לבטל הרשמות קודם.`);
    const now = Date.now();
    const fill = await fillFromWaitlist(tx, sid, s, cap - s.count, now);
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
    style: str(d.style ?? '', 30),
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
      const s = (await tx.get(f.ref)).data();
      if (s.cancelled || s.startAt <= now) return;
      const cap = Math.max(upd.cap, s.count);
      if (cap > upd.cap) kept++;
      const next = { ...s, name, time };
      const fill = await fillFromWaitlist(tx, f.id, next, cap - s.count, now);
      // A new time: tell everyone registered or waiting, except those moved in just now (their message has the new time).
      const told = s.time === time || T.studioEpoch(s.date, time) <= now ? [] : (await tx.get(db.collection('bookings').where('sessionId', '==', f.id))).docs
        .filter((d) => ['booked', 'wait'].includes(d.data().status) && !fill.ids.includes(d.id));
      const mems = await Promise.all(told.map((d) => tx.get(db.doc(`members/${d.data().uid}`))));
      fill.writes();
      told.forEach((d, i) => notify(tx, 'class_time_changed', d.data().uid, mems[i].data(), [name, whenOf(next)], { bookingId: d.id }));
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

/** Studio admins, managed from the admin site's settings. Document id = phone in E.164.
 *  Senior admins (owner: true) are set only outside the site and can't be removed; admins added here are regular. */
export const adminSetAdmin = onCall(async (req) => {
  await requireAdmin(req);
  const phone = toE164(req.data?.phone);
  const name = str(req.data?.name, 60);
  if (!phone) fail('invalid-argument', 'מספר נייד לא תקין');
  if (!name) fail('invalid-argument', 'צריך שם');
  const ref = db.doc(`admins/${phone}`);
  if ((await ref.get()).exists) return { existed: true };
  await ref.set({ name, addedAt: Date.now(), addedBy: req.auth.token.phone_number || '' });
  return { existed: false };
});

export const adminRemoveAdmin = onCall(async (req) => {
  await requireAdmin(req);
  const phone = toE164(req.data?.phone);
  if (!phone) fail('invalid-argument', 'מספר נייד לא תקין');
  // Never lock the studio out: no removing yourself, and never the last admin.
  if (phone === req.auth.token.phone_number) fail('failed-precondition', 'אי אפשר להסיר את עצמך');
  const ref = db.doc(`admins/${phone}`);
  const a = await ref.get();
  if (!a.exists) return { ok: true };
  if (a.data().owner === true) fail('failed-precondition', 'אי אפשר להסיר מנהלת ראשית');
  const all = await db.collection('admins').get();
  if (all.size <= 1) fail('failed-precondition', 'חייבת להישאר לפחות מנהלת אחת');
  await ref.delete();
  return { ok: true };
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
  await ref.set({ name, gender: genderOf({ name }), email: '', phone, credits: 0, creditsExpire: null, unlimitedUntil: null, trialGiven: true, createdAt: Date.now() });
  return { uid: user.uid, existed: false };
});

/* --------------------------------------------------------------- payments -- */

/** Adds a product's entries or membership days to a member document (inside a transaction). */
/** Adds the product to her balance. Returns the date it is valid until. */
function applyProduct(tx, memRef, m, product) {
  const today = T.studioToday();
  if (product.type === 'monthly') {
    const from = m.unlimitedUntil && m.unlimitedUntil >= today ? T.addDays(m.unlimitedUntil, 1) : today;
    const until = T.addDays(from, product.validDays - 1);
    tx.update(memRef, { unlimitedUntil: until });
    return until;
  }
  const exp = T.addDays(today, product.validDays);
  const creditsExpire = m.creditsExpire && m.creditsExpire > exp ? m.creditsExpire : exp;
  tx.update(memRef, { credits: FieldValue.increment(product.credits), creditsExpire });
  return creditsExpire;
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
    const until = applyProduct(tx, memRef, m.data(), p);
    notify(tx, 'purchase_received', uid, m.data(), [p.name, p.price, dayOf(until)], { orderId: orderRef.id });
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
  if (req.data?.terms !== true) fail('failed-precondition', 'צריך לאשר את התקנון לפני רכישה. כדאי לרענן את הדף ולנסות שוב.');
  const [pSnap, mSnap] = await Promise.all([db.doc(`products/${productId}`).get(), db.doc(`members/${uid}`).get()]);
  if (!pSnap.exists || pSnap.data().active === false) fail('not-found', 'המוצר לא זמין');
  if (!mSnap.exists || !mSnap.data().name) fail('failed-precondition', 'צריך להשלים שם לפני רכישה');
  // Her details from the purchase summary (Grow's review asks for name, phone, country and email before the payment). Saved for next time, below.
  const payer = req.data?.payer && {
    name: [str(req.data.payer.first, 30), str(req.data.payer.last, 30)].filter(Boolean).join(' '),
    email: str(req.data.payer.email, 120), country: str(req.data.payer.country, 2),
  };
  if (payer) {
    if (payer.name.split(/\s+/).length < 2) fail('invalid-argument', 'צריך שם פרטי ושם משפחה');
    if (!isEmail(payer.email)) fail('invalid-argument', 'כתובת המייל לא תקינה');
    if (!/^[A-Z]{2}$/.test(payer.country)) fail('invalid-argument', 'צריך לבחור מדינה');
  }
  const p = pSnap.data(), m = { ...mSnap.data(), ...payer };
  if (!(p.price > 0)) fail('failed-precondition', 'למוצר אין מחיר');
  // She owes entries: a card that only pays them back would leave her unable to book. Refused when a bigger one is on sale (same rule on the site),
  // unless she said that paying back is all she wants (debtOnly).
  const owed = Math.max(0, -(m.credits || 0)), debtOnly = owed > 0 && req.data?.debtOnly === true, covers = (x) => x.type !== 'monthly' && x.credits > owed;
  if (!debtOnly && owed > 0 && p.type !== 'monthly' && !covers(p) && (await db.collection('products').get()).docs.some((d) => d.data().active !== false && covers(d.data()))) {
    fail('failed-precondition', `יש חוב של ${owed === 1 ? 'כניסה אחת' : `${owed} כניסות`}. כדי לכסות אותו ולהירשם לשיעור צריך כרטיסייה של ${owed + 1} כניסות לפחות.`, { owed });
  }
  const st = await settings();
  // Until online payments are switched on for everyone, admins can buy, to test the payment flow on the live site.
  const phone = req.auth.token.phone_number;
  const tester = st.onlinePayments !== true && !!phone && (await db.doc(`admins/${phone}`).get()).exists;
  if (!provider() || (st.onlinePayments !== true && !tester)) fail('failed-precondition', 'רכישה באתר עוד לא פעילה. אפשר לרכוש בסטודיו.');
  // Grow requires a first and last name, and an Israeli mobile number.
  if (String(m.name).trim().split(/\s+/).length < 2) fail('failed-precondition', 'לחשבונית צריך שם מלא: שם פרטי ושם משפחה. אפשר לעדכן באזור האישי.', { needsFullName: true });
  if (provider().name === 'grow' && !/^05\d{8}$/.test(toLocal(m.phone))) fail('failed-precondition', 'רכישה באתר אפשרית רק עם מספר נייד ישראלי. אפשר לרכוש בסטודיו.');

  if (payer) await mSnap.ref.update(payer);

  const key = randomBytes(24).toString('hex');
  const orderRef = db.collection('orders').doc();
  const order = {
    uid, memberName: m.name, productId, product: productSnapshot(p), sum: p.price, status: 'pending', termsAt: Date.now(),
    provider: provider().name, keyHash: sha(key), createdAt: Date.now(), ...(debtOnly && { debtOnly }),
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
    fail('unavailable', 'לא הצלחנו לפתוח את דף התשלום. אפשר לנסות שוב בעוד רגע.');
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

  let approved = false;
  await db.runTransaction(async (tx) => {
    const cur = await tx.get(orderRef);
    approved = !!cur.data().approvedAt;
    if (cur.data().status === 'paid') return;
    const memRef = db.doc(`members/${o.uid}`);
    const m = await tx.get(memRef);
    if (!m.exists) throw new Error('member missing for paid order ' + orderId);
    const until = applyProduct(tx, memRef, m.data(), o.product);
    notify(tx, 'purchase_received', o.uid, m.data(), [o.product.name, o.sum, dayOf(until)], { orderId });
    tx.update(orderRef, { status: 'paid', paidAt: Date.now(), transactionId: n.transactionId || '', ...payDetails(n.raw) });
  });
  // Separate from crediting: if the approval fails, Grow sends the notification again (up to 5 times), and only this part repeats.
  for (let i = 0; i < 2 && !approved; i++) {
    try { approved = await pv.approve(n.raw); } catch (e) { console.warn('approve failed', orderId, e); }
    if (approved) await orderRef.update({ approvedAt: Date.now() });
  }
  res.status(200).send('ok');
});
