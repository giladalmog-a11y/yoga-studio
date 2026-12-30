// End-to-end checks against the local emulators (npm run emulators, then npm run seed).
//   node scripts/e2e.mjs
// Covers booking, waitlist promotion, late cancellation, payment notification
// security (wrong key, wrong sum, replay) and Firestore rules.
import { createServer } from 'node:http';
import { studioEpoch } from '../functions/time.js';
import { guessGender, FEMALE, MALE } from '../functions/gender.js';
import { styleFor, parseStyles } from '../web/src/style.js';
import { DEFAULT_TEXTS, fillText, policyText, textToSave } from '../web/src/texts.js';
import { countPunches, punch, loyaltyEvery } from '../functions/loyalty.js';
import { redact } from '../functions/assistant.js';
import { readFileSync } from 'node:fs';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { steady, steadyFrom } from '../web/src/steady.js';
import { queueReminders, reminderTimes, templateFor } from '../functions/messages.js';

process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
const P = 'demo-yoga', AUTH = 'http://127.0.0.1:9099', FN = `http://127.0.0.1:5001/${P}/europe-west1`, FS = `http://127.0.0.1:8080/v1/projects/${P}/databases/(default)/documents`;
initializeApp({ projectId: P });
const db = getFirestore();

let pass = 0, failN = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log('  ✓', name); } else { failN++; console.log('  ✗', name, extra); } };

async function signIn(phone) {
  const r1 = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:sendVerificationCode?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phoneNumber: phone, recaptchaToken: 'x' }) }).then((r) => r.json());
  const codes = await fetch(`${AUTH}/emulator/v1/projects/${P}/verificationCodes`).then((r) => r.json());
  const code = codes.verificationCodes.filter((c) => c.phoneNumber === phone).at(-1).code;
  const r2 = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPhoneNumber?key=demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionInfo: r1.sessionInfo, code }) }).then((r) => r.json());
  return { token: r2.idToken, uid: r2.localId };
}
async function call(user, name, data) {
  const r = await fetch(`${FN}/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${user.token}` }, body: JSON.stringify({ data }) });
  const j = await r.json();
  if (j.error) { const e = new Error(j.error.message); e.status = j.error.status; e.details = j.error.details; throw e; }
  return j.result;
}
const rejects = async (p) => { try { await p; return null; } catch (e) { return e; } };
const member = async (uid) => (await db.doc(`members/${uid}`).get()).data();
const session = async (id) => (await db.doc(`sessions/${id}`).get()).data();

// Studio-local date/time helpers (same logic as the app).
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
const addDays = (d, n) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
const dow = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd)).getUTCDay(); };

const run = Date.now().toString(36);
const phones = { admin: '+972500000000', a: '+972541110001', b: '+972541110002', c: '+972541110003' };

console.log('Sign-in and profiles');
const admin = await signIn(phones.admin), A = await signIn(phones.a), B = await signIn(phones.b), C = await signIn(phones.c);
for (const [u, n] of [[A, 'אביב אלף'], [B, 'בת בית'], [C, 'גל גימל']]) await call(u, 'saveProfile', { name: n });
ok((await member(A.uid)).name === 'אביב אלף', 'profile saved');
ok((await member(A.uid)).gender === 'm' && (await member(B.uid)).gender === 'f' && ['נועם כהן', 'Yossi Levi', "ג'ורג' לוי"].every((n) => guessGender(n) === 'm') && ['שירה לוי', 'Anna K', 'שי לי כהן', 'פלונית כהן'].every((n) => guessGender(n) === 'f') && ![...MALE].some((n) => FEMALE.has(n)), 'form of address is guessed from the first name');
const pickGender = (user, uid, body) => fetch(`${FS}/members/${uid}?${Object.keys(body).map((k) => `updateMask.fieldPaths=${k}`).join('&')}`, { method: 'PATCH', headers: { authorization: `Bearer ${user.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ fields: body }) }).then((r) => r.status);
const G = (v) => ({ gender: { stringValue: v } });
ok(await pickGender(A, A.uid, G('f')) === 200 && await pickGender(A, A.uid, G('x')) === 403 && await pickGender(A, B.uid, G('m')) === 403 && await pickGender(A, A.uid, { ...G('m'), credits: { integerValue: '99' } }) === 403, 'a member chooses it for herself, and nothing else');
await call(A, 'saveProfile', { name: 'אביב אלף' });
ok((await member(A.uid)).gender === 'f', 'and saving the details keeps the choice');
ok((await rejects(call(A, 'saveProfile', { name: 'אחת' })))?.status === 'INVALID_ARGUMENT', 'single-word name rejected');

console.log('WhatsApp welcome');
// Stands in for 360dialog (functions/.env.local: WHATSAPP_TEMPLATES with every template, D360_BASE_URL=http://127.0.0.1:5999).
const waSent = [], waText = [], claude = [];
let refused = 0;
let claudeSays = {};
const claudeDoes = []; // tool calls it makes before the answer, one response each
const wa = createServer((req, res) => {
  let b = ''; req.on('data', (c) => { b += c; }).on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/v1/messages')) { // Claude
      claude.push({ key: req.headers.authorization, ...JSON.parse(b) });
      if (claudeSays.status) { res.statusCode = claudeSays.status; res.end('{"type":"error","error":{"type":"invalid_request_error","message":"no"}}'); return; }
      res.end(JSON.stringify({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify(claudeSays) }], ...claudeDoes.shift() }));
      return;
    }
    const m = JSON.parse(b);
    if (m.template?.name === 'customer_waiting' && !refused++) { res.statusCode = 429; res.end('{"error":"Too many requests for one number"}'); return; }
    (m.type === 'text' ? waText : waSent).push({ path: req.url, key: req.headers['d360-api-key'], ...m });
    res.end(JSON.stringify({ messages: [{ id: m.type === 'text' ? `wamid.bot${run}${waText.length}` : `wamid.t${run}${waSent.length}` }] }));
  });
}).listen(5999, '127.0.0.1');
const newPhone = '+97254' + String(Date.now()).slice(-7), N = await signIn(newPhone);
await call(N, 'saveProfile', { name: 'נועה חדשה' });
const welcome = async () => (await db.doc(`notifications/welcome_${N.uid}`).get()).data();
for (let i = 0; i < 40 && (await welcome())?.status === 'pending'; i++) await new Promise((r) => setTimeout(r, 250));
const w0 = waSent.find((m) => m.to === newPhone.slice(1));
ok((await welcome())?.status === 'sent' && w0?.path === '/messages' && w0.key === 'local-test', 'new member gets the welcome message', JSON.stringify(await welcome()));
ok(w0?.template?.name === 'welcome' && w0.template.language.code === 'he' && w0.template.components[0].parameters[0].text === 'נועה', 'welcome uses the template and her first name');
const manPhone = '+97255' + String(Date.now()).slice(-7), Y = await signIn(manPhone);
await call(Y, 'saveProfile', { name: 'יואב חדש' });
for (let i = 0; i < 40 && !waSent.some((m) => m.to === manPhone.slice(1)); i++) await new Promise((r) => setTimeout(r, 250));
ok(waSent.find((m) => m.to === manPhone.slice(1))?.template.name === 'welcome_m', 'a man is welcomed as a man');
await call(N, 'saveProfile', { name: 'נועה אחרת' });
await new Promise((r) => setTimeout(r, 1500));
ok(waSent.filter((m) => m.to === newPhone.slice(1)).length === 1, 'changing the name sends nothing more');

/** Waits for a template to reach a phone (n-th time), and returns its parameters. */
async function waTo(phone, template, n = 1) {
  for (let i = 0; i < 40; i++) {
    const hits = waSent.filter((m) => m.to === phone.slice(1) && m.template.name === template);
    if (hits.length >= n) return hits[n - 1].template.components[0].parameters.map((p) => p.text);
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

console.log('Admin desk sale');
for (const u of [A, B, C]) await db.doc(`members/${u.uid}`).update({ credits: 0, creditsExpire: null, unlimitedUntil: null });
await call(admin, 'adminGrant', { uid: A.uid, productId: 'card5', method: 'מזומן' });
await call(admin, 'adminGrant', { uid: B.uid, productId: 'card5', method: 'ביט' });
await call(admin, 'adminGrant', { uid: C.uid, productId: 'monthly', method: 'מזומן' });
ok((await member(A.uid)).credits === 5, 'card of 5 loaded');
ok((await member(C.uid)).unlimitedUntil >= addDays(today, 29), 'monthly membership set');
ok((await rejects(call(A, 'adminGrant', { uid: A.uid, productId: 'card10' })))?.status === 'PERMISSION_DENIED', 'member cannot call admin functions');

console.log('Booking and waitlist (class with 1 seat, in 3 days)');
const date = addDays(today, 3), cid = 'e2e' + run;
await db.doc(`classes/${cid}`).set({ day: dow(date), time: '10:00', dur: 60, name: 'בדיקה', teacher: 'נועה', room: 'אולם קטן', cap: 1, active: true });
const sid = `${date}_${cid}`;
ok((await call(A, 'book', { classId: cid, date })).status === 'booked', 'A booked');
ok((await call(B, 'book', { classId: cid, date })).status === 'wait', 'B on waitlist (class full)');
ok((await call(C, 'book', { classId: cid, date })).status === 'wait', 'C on waitlist');
ok((await rejects(call(A, 'book', { classId: cid, date })))?.status === 'ALREADY_EXISTS', 'double booking rejected');
ok((await member(A.uid)).credits === 4 && (await member(B.uid)).credits === 5, 'only booked seat used a credit');
let s = await session(sid);
ok(s.count === 1 && s.waitCount === 2, 'session counts 1 booked / 2 waiting', JSON.stringify(s));
ok((await rejects(call(B, 'cancel', { bookingId: `${sid}_${A.uid}` })))?.status === 'PERMISSION_DENIED', "cannot cancel someone else's booking");

const r = await call(A, 'cancel', { bookingId: `${sid}_${A.uid}` });
ok(r.refunded && r.promoted === 'בת בית', 'A cancels early: refunded, B promoted', JSON.stringify(r));
{
  const creditsAfter = (await member(A.uid)).credits;
  const again = await call(A, 'cancel', { bookingId: `${sid}_${A.uid}` });
  ok(again.already === true && !again.refunded && (await member(A.uid)).credits === creditsAfter, 'cancelling twice is harmless (no error, no double refund)', JSON.stringify(again));
}
ok((await member(A.uid)).credits === 5 && (await member(B.uid)).credits === 4, 'credits: A refunded, B charged on promotion');
{
  const when = `יום ${['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'][dow(date)]} ${+date.slice(8)}.${+date.slice(5, 7)} בשעה 10:00`;
  const [bk, wl, cx, pr, buy] = await Promise.all([waTo(phones.a, 'class_booked'), waTo(phones.b, 'waitlist_joined'), waTo(phones.a, 'booking_cancelled'), waTo(phones.b, 'waitlist_promoted'), waTo(phones.a, 'purchase_received')]);
  ok(bk?.[0] === 'אביב' && bk[1] === 'בדיקה' && bk[2] === when && +bk[3] > 0, 'WhatsApp: booking confirmed', JSON.stringify(bk));
  ok(wl?.[2] === when, 'WhatsApp: on the waitlist', JSON.stringify(wl));
  ok(cx?.[3] === 'חזרה לכרטיסייה שלך', 'WhatsApp: cancelled, entry returned', JSON.stringify(cx));
  ok(pr?.[0] === 'בת' && pr[2] === when, 'WhatsApp: moved in from the waitlist', JSON.stringify(pr));
  ok(buy?.length === 4 && /^\d+\.\d+\.\d\d$/.test(buy[3]), 'WhatsApp: purchase received', JSON.stringify(buy));
}
s = await session(sid);
ok(s.count === 1 && s.waitCount === 1, 'session counts after promotion', JSON.stringify(s));
const rc = await call(C, 'cancel', { bookingId: `${sid}_${C.uid}` });
ok(!rc.refunded && (await session(sid)).waitCount === 0, 'leaving the waitlist');

console.log('Late cancellation');
{
  // Widen the window to 100 hours instead of depending on the time of day.
  const st = db.doc('settings/studio'), prev = (await st.get()).data().cancelHours;
  await st.update({ cancelHours: 100 });
  try {
    const ld = addDays(today, 2), lid = 'late' + run;
    await db.doc(`classes/${lid}`).set({ day: dow(ld), time: '10:00', dur: 60, name: 'בדיקה מאוחרת', teacher: 'נועה', room: 'אולם קטן', cap: 5, active: true });
    await call(A, 'book', { classId: lid, date: ld });
    const bid = `${ld}_${lid}_${A.uid}`;
    const e = await rejects(call(A, 'cancel', { bookingId: bid }));
    ok(e?.details?.late === true, 'late cancel asks for confirmation');
    const before = (await member(A.uid)).credits;
    const lr = await call(A, 'cancel', { bookingId: bid, acceptLate: true });
    ok((await waTo(phones.a, 'booking_cancelled', 2))?.[3].startsWith('לא חזרה'), 'WhatsApp: late cancel says the entry was not returned');
    ok(lr.late && !lr.refunded && (await member(A.uid)).credits === before, 'confirmed late cancel: no refund');
    await call(C, 'book', { classId: lid, date: ld });
    const lc = await call(C, 'cancel', { bookingId: `${ld}_${lid}_${C.uid}` });
    ok(lc.late && !lc.refunded, 'monthly member: late cancel needs no confirmation');
    // Promoted from the waitlist inside the late window: cancelling is free.
    const pid = 'promo' + run;
    await db.doc(`classes/${pid}`).set({ day: dow(ld), time: '11:00', dur: 60, name: 'קידום מאוחר', teacher: 'נועה', room: 'אולם קטן', cap: 1, active: true });
    await call(C, 'book', { classId: pid, date: ld });
    ok((await call(B, 'book', { classId: pid, date: ld })).status === 'wait', 'B waits for a 1-seat class');
    const pr = await call(C, 'cancel', { bookingId: `${ld}_${pid}_${C.uid}` });
    ok(pr.promoted === 'בת בית', 'B promoted inside the late window');
    const bc = (await member(B.uid)).credits;
    const br = await call(B, 'cancel', { bookingId: `${ld}_${pid}_${B.uid}` });
    ok(!br.late && br.refunded && (await member(B.uid)).credits === bc + 1, 'promoted-late member cancels free', JSON.stringify(br));
  } finally { await st.update({ cancelHours: prev }); }
}

console.log('Admin edits seats');
{
  const d3 = addDays(today, 4), c3 = 'cap' + run, s3 = `${d3}_${c3}`;
  await db.doc(`classes/${c3}`).set({ day: dow(d3), time: '11:00', dur: 60, name: 'קיבולת', teacher: 'נועה', room: '', cap: 1, active: true });
  // a date nobody booked yet can be edited (it used to say "only after the first booking")
  const r0 = await call(admin, 'adminEditSession', { classId: c3, date: d3, cap: 3, teacher: 'נועה' });
  ok(r0.cap === 3 && (await session(s3)).cap === 3, 'seats changed on a date with no bookings yet', JSON.stringify(r0));
  const r9 = await call(admin, 'adminEditSession', { classId: c3, date: d3, teacher: 'מיכל' });
  ok(r9.cap === 3 && (await session(s3)).cap === 3 && (await session(s3)).teacher === 'מיכל', 'changing only the teacher keeps the seats', JSON.stringify(r9));
  await call(admin, 'adminEditSession', { classId: c3, date: d3, cap: 1, teacher: 'נועה' });
  for (const u of [A, B]) await db.doc(`members/${u.uid}`).update({ credits: 5, creditsExpire: null });
  await call(A, 'book', { classId: c3, date: d3 });
  ok((await call(B, 'book', { classId: c3, date: d3 })).status === 'wait', 'B waits (1 seat)');
  ok((await rejects(call(admin, 'adminEditSession', { classId: c3, date: d3, cap: 0 })))?.status === 'INVALID_ARGUMENT', 'zero seats rejected');
  const bBefore = (await member(B.uid)).credits;
  const r1 = await call(admin, 'adminEditSession', { classId: c3, date: d3, cap: 2, teacher: 'נועה' });
  const ss = await session(s3);
  ok(r1.promoted.includes('בת בית') && ss.count === 2 && ss.waitCount === 0 && (await member(B.uid)).credits === bBefore - 1, 'raising seats moves B in from the waitlist and charges her', JSON.stringify(ss));
  ok((await rejects(call(admin, 'adminEditSession', { classId: c3, date: d3, cap: 1 })))?.status === 'FAILED_PRECONDITION', 'cannot cut seats below who is booked');
  // weekly class: change carries to the booked upcoming date, never below its bookings
  const r2 = await call(admin, 'adminEditClass', { classId: c3, data: { name: 'קיבולת', time: '11:30', dur: 60, cap: 1, teacher: 'יעל', room: '' } });
  const s4 = await session(s3);
  ok((await db.doc(`classes/${c3}`).get()).data().cap === 1 && s4.cap === 2 && s4.teacher === 'יעל' && s4.time === '11:30' && r2.kept === 1, 'weekly edit reaches booked dates, keeps seats >= bookings', JSON.stringify(r2));
  const tc = await Promise.all([phones.a, phones.b].map((p) => waTo(p, 'class_time_changed')));
  ok(tc.every((x) => x?.[2].endsWith('11:30')), 'WhatsApp: new time sent to those registered', JSON.stringify(tc));
  const r3 = await call(admin, 'adminEditClass', { classId: c3, data: { name: 'קיבולת', time: '11:30', dur: 60, cap: 8, teacher: 'יעל', room: '' } });
  ok((await session(s3)).cap === 8 && r3.updated === 1, 'weekly seat increase reaches booked dates');
  ok((await rejects(call(A, 'adminEditClass', { classId: c3, data: { name: 'x', time: '10:00', cap: 5 } })))?.status === 'PERMISSION_DENIED', 'members cannot edit classes');
}

console.log('Admin cancels an occurrence');
const d2 = addDays(today, 4), cid2 = 'cx' + run;
await db.doc(`classes/${cid2}`).set({ day: dow(d2), time: '09:00', dur: 60, name: 'יבוטל', teacher: 'יעל', room: 'אולם גדול', cap: 5, active: true });
await call(B, 'book', { classId: cid2, date: d2 });
const bBefore = (await member(B.uid)).credits;
const cs = await call(admin, 'adminCancelSession', { classId: cid2, date: d2 });
ok(cs.refunded === 1 && (await member(B.uid)).credits === bBefore + 1, 'cancelled occurrence refunds entries');
ok((await waTo(phones.b, 'class_called_off'))?.[1] === 'יבוטל', 'WhatsApp: studio cancelled the class');
ok((await rejects(call(A, 'book', { classId: cid2, date: d2 })))?.status === 'FAILED_PRECONDITION', 'cannot book a cancelled occurrence');

console.log('Admin removes a weekly class');
{
  const wid = 'rw' + run, later = addDays(d2, 7), before = (await member(B.uid)).credits;
  await db.doc(`classes/${wid}`).set({ day: dow(d2), time: '12:00', dur: 60, name: 'יוסר', teacher: 'יעל', cap: 5, active: true });
  await call(B, 'book', { classId: wid, date: d2 });
  await call(B, 'book', { classId: wid, date: later });
  ok((await rejects(call(B, 'adminRemoveClass', { classId: wid })))?.status === 'PERMISSION_DENIED', 'members cannot remove a class');
  const r = await call(admin, 'adminRemoveClass', { classId: wid });
  const st = await Promise.all([d2, later].map(async (d) => [(await db.doc(`sessions/${d}_${wid}`).get()).data().cancelled, (await db.doc(`bookings/${d}_${wid}_${B.uid}`).get()).data().status]));
  ok((await db.doc(`classes/${wid}`).get()).data().active === false && st.every(([c, s]) => c === true && s === 'cancelled'), 'removing a weekly class cancels the coming bookings');
  ok(r.affected === 2 && r.refunded === 2 && (await member(B.uid)).credits === before, 'and gives the entries back');
  ok((await call(admin, 'adminRemoveClass', { classId: wid })).affected === 0 && (await member(B.uid)).credits === before, 'removing it again gives nothing more');
}

console.log('Admin cancels a one-time class');
const once = async (id) => { await db.doc(`classes/${id}`).set({ day: dow(d2), date: d2, time: '11:00', dur: 60, name: 'חד פעמי', teacher: 'יעל', cap: 5, active: true }); return id; };
const active = async (id) => (await db.doc(`classes/${id}`).get()).data().active;
const o1 = await once('o1' + run), o2 = await once('o2' + run);
ok((await rejects(call(B, 'book', { classId: o1, date: addDays(d2, 7) })))?.status === 'INVALID_ARGUMENT', 'one-time class cannot be booked a week later');
ok((await call(admin, 'adminCancelSession', { classId: o1, date: d2 })).removed === true && (await active(o1)) === false, 'with nobody registered it leaves the timetable');
await call(B, 'book', { classId: o2, date: d2 });
const c2 = await call(admin, 'adminCancelSession', { classId: o2, date: d2 });
ok(c2.removed === false && c2.refunded === 1 && (await active(o2)) === true, 'with someone registered it stays, marked cancelled');
ok((await call(admin, 'adminCancelSession', { classId: o2, date: d2 })).removed === false && (await active(o2)) === true, 'cancelling it again keeps it');
ok(cs.removed === false && (await active(cid2)) === true, 'cancelling one date of a weekly class keeps the class');

console.log('Payment notification security');
ok((await rejects(call(A, 'createCheckout', { productId: 'card5' })))?.status === 'FAILED_PRECONDITION', 'no purchase without approving the terms');
const payer = { first: 'אביב', last: 'אלף בית', email: 'aviv@example.com', country: 'IL' };
ok((await rejects(call(A, 'createCheckout', { productId: 'card5', terms: true, payer: { ...payer, email: 'aviv' } })))?.status === 'INVALID_ARGUMENT', 'a purchase with a bad email is rejected');
ok((await rejects(call(A, 'createCheckout', { productId: 'card5', terms: true, payer: { ...payer, last: '' } })))?.status === 'INVALID_ARGUMENT', 'a purchase without a last name is rejected');
const co = await call(A, 'createCheckout', { productId: 'card5', terms: true, payer });
{ const m = await member(A.uid); ok(m.name === 'אביב אלף בית' && m.email === payer.email && m.country === 'IL', 'the details from the purchase summary are saved'); }
const u = new URL(co.url), order = u.searchParams.get('order'), key = u.searchParams.get('key'), pid = u.searchParams.get('pid');
const notify = (k, body) => fetch(`${FN}/paymentNotify?order=${order}&key=${k}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const credits0 = (await member(A.uid)).credits;
ok((await notify('a'.repeat(48), { status: '1', processId: pid, sum: 320 })).status === 200, 'forged key ignored (200, nothing credited)');
ok((await notify(key, { status: '1', processId: pid, sum: 1 })).status === 409, 'wrong amount rejected');
ok((await notify(key, { status: '1', processId: 'other', sum: 320 })).status === 409, 'wrong process id rejected');
ok((await member(A.uid)).credits === credits0, 'no credits after rejected notifications');
const approvedAt = async () => (await db.doc(`orders/${order}`).get()).data().approvedAt;
ok((await notify(key, { status: '1', processId: pid, sum: 320, failApprove: true })).status === 200, 'genuine notification accepted');
ok(!(await approvedAt()), 'an approval that failed is not recorded as done');
ok((await notify(key, { status: '1', processId: pid, sum: 320 })).status === 200, 'replay accepted (idempotent)');
const firstApproval = await approvedAt();
await notify(key, { status: '1', processId: pid, sum: 320 });
ok(firstApproval && (await approvedAt()) === firstApproval, 'the approval is retried on the resend, then not repeated');
ok((await member(A.uid)).credits === credits0 + 5, 'credited exactly once', `${credits0} -> ${(await member(A.uid)).credits}`);
ok((await db.doc(`orders/${order}`).get()).data().status === 'paid', 'order marked paid');

console.log('Evening reminder');
{
  const rd = addDays(today, 1), rid = 'rem' + run, rs = `${rd}_${rid}`;
  await db.doc(`classes/${rid}`).set({ day: dow(rd), time: '18:00', dur: 60, name: 'שיעור מחר', teacher: 'נועה', cap: 1, active: true });
  for (const u of [A, B]) await db.doc(`members/${u.uid}`).update({ credits: 5, creditsExpire: null });
  await call(A, 'book', { classId: rid, date: rd });
  await call(B, 'book', { classId: rid, date: rd }); // waiting: no reminder
  const at = (d, t) => studioEpoch(d, t), sent = async (u) => (await db.collection('notifications').where('bookingId', '==', `${rs}_${u.uid}`).get()).docs.filter((d) => d.id.startsWith('reminder_')).length, queued = async (u) => (await sent(u)) > 0;
  await db.doc(`bookings/${rs}_${A.uid}`).update({ createdAt: at(today, '18:00') });
  await queueReminders(db, at(today, '19:00'));
  ok(!(await queued(A)), 'registered just now: no reminder on top of the confirmation');
  const old = () => db.doc(`bookings/${rs}_${A.uid}`).update({ createdAt: 0 });
  await old(); await queueReminders(db, at(today, '18:50'));
  ok(!(await queued(A)), 'not before its time');
  await queueReminders(db, at(today, '19:00')); await queueReminders(db, at(today, '19:15'));
  const rm = await waTo(phones.a, 'class_reminder');
  ok(rm?.[1] === 'שיעור מחר' && rm[2].endsWith('18:00') && !(await queued(B)), 'reminder goes to the registered, not to the waitlist', JSON.stringify(rm));
  await new Promise((r) => setTimeout(r, 1000));
  ok(waSent.filter((m) => m.to === phones.a.slice(1) && m.template.name === 'class_reminder').length === 1, 'running twice reminds once');

  await db.doc('settings/messages').set({ reminders: [24, 3] });
  await queueReminders(db, at(today, '19:00')); await queueReminders(db, at(rd, '14:45'));
  ok(await sent(A) === 1, 'with other times chosen, the evening one is not sent');
  await queueReminders(db, at(today, '18:00')); await queueReminders(db, at(rd, '15:05')); await queueReminders(db, at(rd, '15:15'));
  const soon = await waTo(phones.a, 'class_reminder_soon');
  ok(await sent(A) === 3 && soon?.[1] === 'שיעור מחר' && !(await queued(B)), 'two times, two reminders; on the day itself the text without "tomorrow"', JSON.stringify([await sent(A), soon]));
  await db.doc('settings/messages').set({ reminders: [4] });
  await pickGender(A, A.uid, G('m')); await queueReminders(db, at(rd, '14:00')); await pickGender(A, A.uid, G('f'));
  ok((await waTo(phones.a, 'class_reminder_soon_m'))?.[1] === 'שיעור מחר', 'someone addressed as a man gets the masculine text');
  await db.doc('settings/messages').set({ reminders: [2], class_reminder: false });
  await queueReminders(db, at(rd, '16:00'));
  ok(await sent(A) === 4, 'switched off: none');
  const mine = (notifs) => db.doc(`members/${A.uid}`).update({ notifs });
  await mine({ class_reminder: true, reminders: [5] });
  await queueReminders(db, at(rd, '13:00'));
  ok(await sent(A) === 5, 'off for the studio, on for her: reminded at the time she chose');
  await db.doc('settings/messages').set({ reminders: [6] });
  await queueReminders(db, at(rd, '12:00'));
  ok(await sent(A) === 5, "her times replace the studio's");
  await mine({ class_reminder: false }); await queueReminders(db, at(rd, '12:05'));
  ok(await sent(A) === 5, 'on for the studio, off for her: none');
  await mine({}); await queueReminders(db, at(rd, '12:10'));
  ok(await sent(A) === 6, "no choice of her own: the studio's times");
  await db.doc('settings/messages').delete();
  const early = { date: rd, time: '07:00' }, is = (list, ...want) => JSON.stringify(reminderTimes(early, list)) === JSON.stringify(want);
  ok(is([3], at(today, '21:00')) && is([3, 'evening'], at(today, '19:00')) && is([3, 2], at(today, '21:00')) && is(undefined, at(today, '19:00')), 'no reminders at night: moved to 21:00, and not twice in one evening');
  ok(is(['evening 20:30'], at(today, '20:30')) && is([3, 'evening 21:30'], at(today, '21:30')) && is([3, 'evening 16:00'], at(today, '16:00')) && is(['evening 03:00']), 'the evening reminder goes out at the chosen time');
}

console.log('Free class after N classes');
{
  const pd = addDays(today, 1), end = studioEpoch(pd, '12:00'), id = (i) => `pn${i}${run}`, bid = (i) => `${pd}_${id(i)}_${C.uid}`;
  for (const i of [1, 2, 3, 4]) await db.doc(`classes/${id(i)}`).set({ day: dow(pd), time: `0${5 + i}:00`, dur: 60, name: `ניקוב ${i}`, teacher: 'נועה', cap: 5, active: true });
  const st0 = (await db.doc('settings/studio').get()).data();
  await db.doc('settings/studio').update({ loyaltyEvery: 3 });
  await db.doc(`members/${C.uid}`).update({ credits: 4, creditsExpire: addDays(today, 2), unlimitedUntil: null, punches: 0 });
  const go = (now) => countPunches(db, now), c = () => member(C.uid), cBook = (i) => call(C, 'book', { classId: id(i), date: pd });
  await cBook(1); await cBook(2);
  await go(studioEpoch(pd, '06:59'));
  ok(!(await c()).punches, 'a class counts only once it is over');
  await go(end); await go(end);
  ok((await c()).punches === 2 && (await c()).credits === 2, 'each class counts once');
  await call(admin, 'adminCancel', { bookingId: bid(2) });
  ok((await c()).punches === 1 && (await c()).credits === 3, 'an entry given back takes the punch back');
  await cBook(3); await cBook(2); await go(end);
  const w = await c();
  ok(w.punches === 0 && w.credits === 2 && w.creditsExpire === addDays(pd, 30) && w.freeAt === end, 'the third class gives a free one, good for 30 days', JSON.stringify(w));
  const told = await waTo(phones.c, 'free_class');
  ok(told?.[0] === 'גל' && told[1] === '3' && told[2].startsWith('עד ') && !(await waTo(phones.c, 'free_class', 2)), 'and she is told once on WhatsApp', JSON.stringify(told));
  await db.doc(`members/${C.uid}`).update({ unlimitedUntil: addDays(today, 5) });
  await cBook(4); await go(end);
  ok((await c()).punches === 0, 'a class in a monthly plan is not counted');
  ok(loyaltyEvery({ loyaltyEvery: 1 }) === 3 && loyaltyEvery({ loyaltyEvery: 500 }) === 99 && loyaltyEvery({}) === 10 && punch({ punches: 2, credits: 3, creditsExpire: '2020-01-01' }, 3, end).credits === 1, 'the number stays between 3 and 99, and expired entries do not come back');
  await db.doc('settings/studio').set(st0);
}

console.log('WhatsApp templates');
{
  await waTo(phones.a, 'purchase_received', 2);
  await new Promise((r) => setTimeout(r, 1500));
  const vars = Object.fromEntries(JSON.parse(readFileSync(new URL('../docs/whatsapp-templates.json', import.meta.url))).map((t) => [t.name, new Set(t.text.match(/\{\{\d\}\}/g)).size]));
  const bad = waSent.filter((m) => vars[m.template.name] !== m.template.components[0].parameters.length);
  ok(!bad.length && Object.keys(vars).filter((n) => !/^customer_waiting|^answer_from|_m$/.test(n)).every((n) => waSent.some((m) => m.template.name === n)), 'every template was sent, with the number of values its text has', JSON.stringify(bad.slice(0, 2)));
  const men = Object.keys(vars).filter((n) => n.endsWith('_m')), pick = (template, gender) => templateFor({ template, gender });
  process.env.WHATSAPP_TEMPLATES = men.join();
  const on = men.every((n) => pick(n.slice(0, -2), 'm') === n && pick(n.slice(0, -2), 'f') === n.slice(0, -2) && vars[n] === vars[n.slice(0, -2)]) && pick('class_booked', 'm') === 'class_booked';
  process.env.WHATSAPP_TEMPLATES = '';
  ok(men.length === 4 && on && pick('class_reminder', 'm') === 'class_reminder' && pick('welcome', 'm') === 'welcome_m', 'masculine texts: for men only, and until approved the usual one (never the feminine welcome)');
  ok(waSent.filter((m) => m.to === phones.a.slice(1) && m.template.name === 'purchase_received').length === 2, 'a repeated payment notice sends one message');
}

console.log('WhatsApp assistant');
{
  const hook = (body, token = 'local-hook') => fetch(`${FN}/whatsappWebhook`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then((r) => r.status);
  const wrap = (field, value) => ({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [{ field, value }] }] });
  let k = 0;
  const say = (phone, body, extra = {}) => { const m = { from: phone.slice(1), id: `wamid.${run}${k++}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body }, ...extra }; return { m, send: () => hook(wrap('messages', { messages: [m] })) }; };
  const until = async (f) => { for (let i = 0; i < 48; i++) { if (await f()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };
  const quiet = () => new Promise((r) => setTimeout(r, 3500));
  const chat = async (p) => (await db.doc(`chats/${p}`).get()).data() || {};
  const Q = '+97253' + String(Date.now()).slice(-7), Z = '+97255' + String(Date.now()).slice(-7);
  claudeSays = { reply: 'שלום, אני העוזרת האוטומטית.', needs_shira: false };

  await db.doc('bot/config').set({ on: false, info: 'חניה: ברחוב' });
  ok(await hook(wrap('messages', {}), 'wrong') === 401, 'webhook refuses a wrong key');
  await say(Q, 'היי').send(); await quiet();
  ok(!claude.length && !waText.length, 'switched off: no answer');

  await db.doc('bot/config').set({ on: true, alerts: '054-9990000, junk' }, { merge: true });
  const one = say(phones.a, 'כמה כניסות נשארו לי? תז 038217618');
  ok(await one.send() === 200, 'webhook accepts a message');
  await one.send(); await say(phones.a, 'ויש מקום מחר?').send();
  await until(() => waText.length); await quiet();
  const c0 = claude[0], sys = c0?.system.map((x) => x.text).join('\n') || '', left = (await member(A.uid)).credits;
  ok(claude.length === 1 && waText.length === 1 && waText[0].to === phones.a.slice(1) && waText[0].text.body === claudeSays.reply, 'two messages in a row (one delivered twice) get one answer', JSON.stringify([claude.length, waText]));
  ok(c0?.key === 'Bearer local-claude' && c0.model === 'claude-opus-5-6' && c0.tools.map((t) => t.name).join() === 'book_class,cancel_class', 'asks Claude, with two tools only: book and cancel');
  ok(sys.includes(`נשארו לה ${left} כניסות`) && sys.includes('חניה: ברחוב') && /₪/.test(sys) && /: יש מקום/.test(sys), 'knows her balance, the notes, prices and where there is room', sys.slice(-500));
  ok(/הודעות אוטומטיות שנשלחו אליה[^]*אישור (הרשמה|רכישה)/.test(sys), 'knows which automatic messages she got', sys.slice(-300));
  ok(!sys.includes('בת בית') && !sys.includes('אביב אלף') && !JSON.stringify(c0).includes('038217618') && JSON.stringify(c0.messages).includes('ויש מקום מחר'), 'no names and no ID number are sent to Claude');

  // Booking and cancelling for the person who writes.
  {
    const P = phones.a, d3 = addDays(today, 3), cls = async (id, name, cap, date = d3, time = '18:00') => { await db.doc(`classes/${id}`).set({ day: dow(date), date, time, dur: 60, name, teacher: 'נועה', cap, active: true }); return `${date}_${id}`; };
    const free = await cls(`as1${run}`, 'שיעור עוזרת', 7), full = await cls(`as2${run}`, 'שיעור מלא', 1);
    await db.doc(`members/${A.uid}`).update({ credits: 5, creditsExpire: null, unlimitedUntil: null });
    await db.doc(`members/${B.uid}`).update({ credits: 5, creditsExpire: null, unlimitedUntil: null });
    await call(B, 'book', { classId: `as1${run}`, date: d3 }); await call(B, 'book', { classId: `as2${run}`, date: d3 });
    const use = (...calls) => ({ stop_reason: 'tool_use', content: calls.map(([name, input], i) => ({ type: 'tool_use', id: `tu_${claude.length}_${i}`, name, input })) });
    const results = () => claude.at(-1).messages.at(-1).content; // what the tools answered
    const talk = async (text, ...does) => { claudeDoes.push(...does); const n = waText.length; claudeSays = { reply: `תשובה ${k}`, needs_shira: false }; await say(P, text).send(); return until(() => waText.length > n); };
    const bk = async (s, u = A) => (await db.doc(`bookings/${s}_${u.uid}`).get()).data()?.status, credits = async () => (await member(A.uid)).credits;
    const B0 = [['book_class', { session: free, waitlist: false }]];

    ok(await talk('תרשמי אותי לשיעור עוזרת', use(...B0)) && await bk(free) === 'booked' && await credits() === 4 && /^בוצע: הרשמה לשיעור שיעור עוזרת, יום .*נשארו 4/.test(results()[0].content), 'books the class she asked for, with an entry', JSON.stringify(results()));
    ok((await db.collection('notifications').where('bookingId', '==', `${free}_${A.uid}`).get()).empty, 'its answer is the confirmation: no automatic message on top');
    await talk('לאן אני רשומה?');
    const now = claude.at(-1).system[1].text;
    ok(now.includes(`[${free}] שיעור עוזרת`) && now.includes('ההרשמות שלה'), 'knows what she is registered to');
    ok(!/מקומות פנויים|\d+ (מקומות|רשומ|נרשמ)/.test(now) && now.includes('שיעור מלא') && /שיעור מלא, 60 דקות.*: מלא/.test(now), 'is never told how many people are in a class, only whether there is room', now.match(/.*(שיעור עוזרת|שיעור מלא).*/g)?.join('\n'));
    await talk('תרשמי אותי שוב', use(...B0));
    ok(results()[0].is_error && await credits() === 4, 'booking twice takes nothing');

    await talk('תרשמי אותי לשיעור המלא', use(['book_class', { session: full, waitlist: false }]));
    ok(results()[0].is_error && results()[0].content.includes('מלא') && !await bk(full), 'a full class: not put on the waitlist unasked');
    await talk('כן, לרשימת המתנה', use(['book_class', { session: full, waitlist: true }]));
    ok(await bk(full) === 'wait' && await credits() === 4 && !/\d+ (לפני|ממתינ|מחכ)/.test(results()[0].content), 'and she joins it when she says so');

    await talk('תבטלי את שניהם', use(['cancel_class', { session: full, accept_late: false }], ['cancel_class', { session: free, accept_late: false }]));
    ok(await bk(full) === 'cancelled' && await bk(free) === 'cancelled' && await credits() === 5 && results().length === 2 && results()[1].content.includes('הכניסה חזרה'), 'cancels both, and the entry is back', JSON.stringify(results()));
    ok(await bk(free, B) === 'booked', "nobody else's booking is touched");
    await talk('תבטלי שוב', use(['cancel_class', { session: free, accept_late: false }]));
    ok(results()[0].is_error && await credits() === 5, 'cancelling twice gives nothing');

    // Late: the class starts within the cancellation window.
    const soon = new Date(Date.now() + 2 * 3600e3), hm = (t) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }).format(t), sd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(soon);
    const late = await cls(`as3${run}`, 'שיעור קרוב', 5, sd, hm(soon));
    await call(A, 'book', { classId: `as3${run}`, date: sd });
    await talk('תבטלי את הקרוב', use(['cancel_class', { session: late, accept_late: true }]));
    ok(await bk(late) === 'booked' && results()[0].is_error && results()[0].content.includes('לא תחזור'), 'a late cancellation is not done before she was asked, even if Claude says she agreed');
    await talk('כן, לבטל', use(['cancel_class', { session: late, accept_late: true }]));
    ok(await bk(late) === 'cancelled' && await credits() === 4 && results()[0].content.includes('לא חזרה'), 'after her yes it is, and the entry is gone');

    await db.doc(`members/${A.uid}`).update({ credits: 0 });
    await talk('תרשמי אותי', use(['book_class', { session: free, waitlist: false, on_debt: true }]));
    ok(results()[0].is_error && results()[0].content.includes('אין כניסות') && await bk(free) === 'cancelled', 'no entries: no booking');

    // A regular without entries may owe up to 5, only here and only after the offer.
    const past = Array.from({ length: 9 }, (_, i) => `${addDays(today, -3 - i)}_reg${run}`), old = (s, status) => db.doc(`bookings/${s}_${A.uid}`).set({ uid: A.uid, sessionId: s, classId: `reg${run}`, date: s.slice(0, 10), time: '08:00', className: 'עבר', status, paidWith: 'credit' });
    const before = (await db.collection('bookings').where('uid', '==', A.uid).where('date', '<=', today).get()).docs.filter((d) => d.data().status === 'booked' && studioEpoch(d.data().date, d.data().time) <= Date.now());
    for (const d of before) await d.ref.update({ status: 'cancelled' });
    for (const s of past) await old(s, 'booked');
    const tenth = `${addDays(today, -20)}_reg${run}`, D = ['book_class', { session: free, waitlist: false, on_debt: true }];
    await old(tenth, 'cancelled'); await talk('תרשמי אותי', use(...B0));
    ok(results()[0].is_error && !results()[0].content.includes('בחוב'), 'nine classes and a cancelled one: not a regular, no offer');
    await old(tenth, 'booked'); await talk('תרשמי אותי בחוב', use(D));
    ok(results()[0].content.includes('מותר להציע') && await bk(free) === 'cancelled' && await credits() === 0, 'ten: she is offered to owe, and nothing is booked before she agrees, even if Claude says she did', results()[0].content);
    await talk('כן, בחוב', use(D));
    ok(await bk(free) === 'booked' && await credits() === -1 && results()[0].content.includes('חוב של כניסה אחת'), 'after her yes she is booked and the balance is -1', results()[0].content);
    ok((await rejects(call(A, 'book', { classId: `as3${run}`, date: sd })))?.details?.needsPlan === true, 'on the site she still has to buy');
    await talk('כמה נשאר לי?'); ok(claude.at(-1).system[1].text.includes('חוב של כניסה אחת'), 'the assistant knows what she owes');
    await talk('תבטלי', use(['cancel_class', { session: free, accept_late: false }]));
    ok(await credits() === 0 && results()[0].content.includes('אין חוב'), 'cancelling in time clears it', results()[0].content);
    await db.doc(`members/${A.uid}`).update({ credits: 3, creditsExpire: addDays(today, -1) });
    await talk('תרשמי אותי בחוב', use(D)); ok(await credits() === -1, 'entries that expired do not count: -1 as well');
    ok(punch({ credits: -1, creditsExpire: addDays(today, -1), punches: 9 }, 10, Date.now()).credits === 0, 'a free class pays back one entry');
    const buy = (productId) => call(A, 'createCheckout', { productId, terms: true });
    ok((await rejects(buy('single')))?.details?.owed === 1 && !!(await buy('card5')).url && !!(await buy('monthly')).url, 'a card that only covers the debt is not sold; a bigger one or a monthly plan is');
    await db.doc(`members/${A.uid}`).update({ credits: -5 }); const five = await rejects(buy('card5'));
    ok(five?.details?.owed === 5 && !!(await buy('card10')).url, 'exactly the debt is not enough either: one more entry is needed');
    ok(!!(await call(A, 'createCheckout', { productId: 'single', terms: true, debtOnly: true })).url, 'she can buy a small card when paying the debt back is all she wants');
    await db.doc(`members/${A.uid}`).update({ credits: -10 });
    ok(!!(await buy('card10')).url, 'when no card is big enough she can still buy');
    await db.doc(`members/${A.uid}`).update({ credits: -1 });
    await call(admin, 'adminGrant', { uid: A.uid, productId: 'card5', method: 'מזומן' });
    ok(await credits() === 4, 'the next card covers the debt');
    await call(A, 'cancel', { bookingId: `${free}_${A.uid}` });
    await db.doc(`members/${A.uid}`).update({ credits: -5 }); await talk('תרשמי אותי בחוב', use(D));
    ok(results()[0].is_error && results()[0].content.includes('מקסימום') && await credits() === -5, 'no more than 5');
    const studio = db.doc('settings/studio');
    await studio.set({ debtMax: 6 }, { merge: true }); await talk('ועכשיו?', use(D));
    ok(await bk(free) === 'booked' && await credits() === -6, 'the admin settings raise the limit');
    await call(A, 'cancel', { bookingId: `${free}_${A.uid}` });
    await studio.set({ debtAfter: 11 }, { merge: true }); await talk('שוב', use(D));
    ok(results()[0].is_error && !results()[0].content.includes('בחוב') && await credits() === -5, 'and how many classes it takes');
    await studio.set({ debtAfter: 10, debtMax: 0 }, { merge: true }); await db.doc(`members/${A.uid}`).update({ credits: 0 }); await talk('שוב', use(D));
    ok(results()[0].is_error && results()[0].content.includes('אין כניסות') && await credits() === 0, '0 switches it off');
    await studio.set({ debtMax: 5 }, { merge: true });
    await db.doc(`members/${A.uid}`).update({ credits: 0 }); await talk('להמתנה בחוב', use(['book_class', { session: full, waitlist: true, on_debt: true }]));
    ok(results()[0].is_error && await bk(full) === 'cancelled' && await credits() === 0, 'and no waitlist without an entry');
    for (const s of [...past, tenth]) await db.doc(`bookings/${s}_${A.uid}`).delete();
    await db.doc(`members/${A.uid}`).update({ creditsExpire: null });
    await db.doc(`members/${A.uid}`).update({ credits: 5 });
    await talk('תרשמי אותי', use(['book_class', { session: 'junk', waitlist: false }]));
    ok(results()[0].is_error, 'a class that does not exist is refused');

    const strangers = claude.length, texts = waText.length; claudeDoes.push(use(...B0)); await say(Q, 'תרשמי אותי').send();
    ok(await until(() => claude.length >= strangers + 2) && results()[0].content.includes('לא רשום באתר'), 'a number without an account cannot book');
    await until(() => waText.length > texts); // her answer is out, so the next check doesn't take it for its own

    // It booked, and then Claude failed: she still hears about it.
    const n = waText.length; claudeSays = { reply: '', needs_shira: false }; claudeDoes.push(use(...B0)); await say(P, 'תרשמי אותי לשיעור עוזרת').send();
    ok(await until(() => waText.length > n) && waText.at(-1).text.body.startsWith('נרשמת לשיעור שיעור עוזרת') && await bk(free) === 'booked', 'after booking she is told even when the answer fails', waText.at(-1)?.text.body);
    // Shira took over.
    await db.doc(`chats/${P}`).set({ pausedUntil: Date.now() + 60e3 }, { merge: true });
    claudeSays = { reply: 'x', needs_shira: false }; const c1 = claude.length; await say(P, 'תבטלי').send(); await quiet();
    ok(claude.length === c1 && await bk(free) === 'booked', 'while Shira is in the chat it does nothing');
    await db.doc(`chats/${P}`).set({ pausedUntil: 0 }, { merge: true });
    await call(A, 'cancel', { bookingId: `${free}_${A.uid}` });
    for (const id of ['as1', 'as2', 'as3']) await db.doc(`classes/${id}${run}`).update({ active: false });
  }

  claudeSays = { reply: 'שירה תחזור אלייך.', needs_shira: true };
  await say(Q, 'אפשר לתרגל אחרי ניתוח?').send();
  ok(await until(async () => (await chat(Q)).needsReply), 'a question for Shira is listed for her');
  const alerts = () => waSent.filter((m) => m.template.name === 'customer_waiting' && m.template.components[0].parameters[1].text.includes('ניתוח'));
  ok(await until(() => alerts().length === 1) && alerts()[0].to === '972549990000' && alerts()[0].template.components[0].parameters.length === 2 && alerts()[0].template.components[0].parameters[0].text === '0' + Q.slice(4), 'Shira gets a WhatsApp alert with the number and the question', JSON.stringify(alerts()));
  ok(refused >= 2, 'a message refused as too many at once is sent again');
  const sentAlerts = waSent.length; await say(Q, 'ואחרי חודש?').send(); await quiet();
  ok(waSent.length === sentAlerts && /ניתוח.* \/ ואחרי חודש/.test((await chat(Q)).needsReplyText), 'a second question while waiting sends no second alert, and both are kept');
  ok(claude.at(-1).system[1].text.includes('לא רשום באתר'), 'an unknown number gets no balance');

  // Shira answers the alert from her private phone.
  const S = '+972549990000', notif = (await db.collection('notifications').where('chatPhone', '==', Q).get()).docs[0].data(), to = (p) => waText.filter((m) => m.to === p.slice(1));
  const q0 = to(Q).length;
  claudeSays = { to_customer: 'שירה אומרת שאפשר, אחרי אישור רופא.', to_shira: null };
  await say(S, 'כן, רק שתביא אישור', { context: { id: notif.providerId } }).send();
  ok(await until(() => to(S).length === 1) && to(Q).length === q0 + 1 && to(Q).at(-1).text.body === claudeSays.to_customer && to(S)[0].text.body.includes(claudeSays.to_customer) && (await chat(Q)).needsReply === false, "Shira's reply to the alert reaches the customer, and she sees what was sent", JSON.stringify([to(S), to(Q).slice(-1)]));
  ok(claude.at(-1).messages[0].content.includes('כן, רק שתביא אישור') && claude.at(-1).messages[0].content.includes('אחרי ניתוח'), 'Claude gets her words and the conversation');
  claudeSays = { reply: 'בשמחה', needs_shira: true };
  await say(Q, 'ומה עם מדרגות?').send();
  ok(await until(() => to(S).length === 2) && to(S)[1].text.body.includes('ומה עם מדרגות'), 'the talk goes on, and the next alert is free text (she wrote within a day)', JSON.stringify(to(S)));
  const q1 = to(Q).length;
  claudeSays = { to_customer: null, to_shira: 'לא נשלח כלום.' };
  await say(S, 'מה השעה?').send();
  ok(await until(() => to(S).length === 3) && to(Q).length === q1 && (await chat(Q)).needsReply === true, 'what is not an answer is not passed on');
  await db.doc(`chats/${Q}`).set({ lastInAt: Date.now() - 30 * 3600e3 }, { merge: true });
  const lateOnes = () => waSent.filter((m) => m.to === Q.slice(1) && m.template.name.startsWith('answer_from'));
  claudeSays = { to_customer: 'אפשר לעלות במדרגות לאט.', to_shira: null };
  await say(S, 'שתעלה לאט').send();
  ok(await until(() => to(S).length === 4) && lateOnes()[0]?.template.name === 'answer_from_shira' && lateOnes()[0].template.components[0].parameters[0].text === claudeSays.to_customer && to(Q).length === q1, 'after 24 hours the answer goes out as a template', JSON.stringify(lateOnes()));
  await db.doc(`chats/${Q}`).set({ needsReply: true }, { merge: true });
  claudeSays = { to_customer: 'You can take the stairs slowly.', to_shira: null };
  await say(S, 'שתעלה לאט').send();
  ok(await until(() => to(S).length === 5) && lateOnes()[1]?.template.name === 'answer_from_shira_en' && lateOnes()[1].template.language.code === 'en', 'and in English to someone who wrote in English');
  await db.doc(`chats/${Q}`).set({ needsReply: true, lastInAt: Date.now() }, { merge: true });
  await db.doc(`chats/${Z}`).set({ needsReply: true }, { merge: true });
  await say(S, 'כן').send();
  ok(await until(() => to(S).length === 6) && to(Q).length === q1 && to(S)[5].text.body.includes('השב'), 'two waiting and no quote: she is asked which');
  await db.doc(`chats/${Z}`).delete();
  claudeSays = { reply: 'שלום', needs_shira: false };
  await say(phones.b, 'כן, תגידי לה שמותר', { context: { id: notif.providerId } }).send(); await quiet();
  ok(to(Q).length === q1, "nobody else can answer in Shira's name");

  const n = waText.length;
  await hook(wrap('smb_message_echoes', { message_echoes: [{ from: '972502405854', to: Q.slice(1), id: `wamid.echo${run}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'היי, כאן שירה' } }] }));
  await say(Q, 'תודה!').send(); await quiet();
  ok(waText.length === n && (await chat(Q)).needsReply === false, 'after Shira answers herself it stays quiet, and the chat leaves the list');

  claudeSays = { status: 400 };
  await say(Z, 'יש שיעור היום?').send();
  ok(await until(() => waText.some((m) => m.to === Z.slice(1) && m.text.body.includes('אבדוק את זה עם שירה'))) && await until(async () => (await chat(Z)).needsReply), 'when Claude fails she is told Shira will answer');
  await say(Z, '', { type: 'audio', text: undefined, audio: { id: '1' } }).send();
  const calls = claude.length;
  ok(await until(() => waText.some((m) => m.to === Z.slice(1) && m.text.body.includes('רק הודעות כתובות'))) && claude.length === calls, 'a voice message gets a fixed answer');
  ok(redact('0501234567 +972501234567 4580 4580 4580 4580') === '0501234567 +972501234567 [מספר הוסתר]', 'card numbers are hidden, phone numbers are not');
  await db.doc('bot/config').delete();
  wa.close();
}

console.log('Notification switches');
{
  const nd = addDays(today, 2), nid = 'sw' + run, bid = `${nd}_${nid}_${A.uid}`;
  await db.doc(`classes/${nid}`).set({ day: dow(nd), time: '18:00', dur: 60, name: 'מתג', teacher: 'נועה', cap: 5, active: true });
  await db.doc(`members/${A.uid}`).update({ credits: 5, creditsExpire: null });
  const last = async (type, n = 1) => { for (let i = 0; i < 40; i++) { const l = (await db.collection('notifications').where('bookingId', '==', bid).get()).docs.map((d) => d.data()).filter((x) => x.type === type && x.status !== 'pending'); if (l.length >= n) return l.sort((x, y) => y.createdAt - x.createdAt)[0].status; await new Promise((r) => setTimeout(r, 250)); } return 'none'; };
  await db.doc('settings/messages').set({ class_booked: false });
  await call(A, 'book', { classId: nid, date: nd });
  ok(await last('class_booked') === 'off', 'a message that is switched off is not sent');
  await call(A, 'cancel', { bookingId: bid });
  const tried = (x) => ['sent', 'failed'].includes(x); // the stand-in for 360dialog is closed by now
  ok(tried(await last('booking_cancelled')), 'the others still are');
  await db.doc('settings/messages').set({ class_booked: true });
  await call(A, 'book', { classId: nid, date: nd });
  ok(tried(await last('class_booked', 2)), 'and it is sent again once switched on');
  const pick = async (v, n) => { await db.doc(`members/${A.uid}`).update({ notifs: { class_booked: v } }); await call(A, 'cancel', { bookingId: bid }); await call(A, 'book', { classId: nid, date: nd }); return last('class_booked', n); };
  ok(await pick(false, 3) === 'off', 'she switched it off for herself: not sent');
  await db.doc('settings/messages').set({ class_booked: false });
  ok(tried(await pick(true, 4)), 'off for the studio, on for her: sent');
  for (const v of [true, false]) await db.doc('settings/messages').set({ class_booked: v, booking_cancelled: false }); // the studio changes its mind twice
  await call(A, 'cancel', { bookingId: bid }); await call(A, 'book', { classId: nid, date: nd });
  ok(tried(await last('class_booked', 5)) && await last('booking_cancelled', 4) === 'off', 'her choice survives every later change by the studio; a message she never touched follows it');
  await db.doc(`members/${A.uid}`).update({ notifs: {} });
  await db.doc('settings/messages').delete();
}

console.log('Classes per week (the graph in the personal area)');
{
  const day = '2026-12-25', now = studioEpoch(day, '12:00'), b = (date, time = '09:00', status = 'booked') => ({ date, time, status }); // a Friday
  const s = (...list) => steady(list, now, day), ns = (x) => x.weeks.map((w) => w.n).join('');
  ok(steadyFrom(day) === '2026-10-04' && ns(s(b('2026-10-03'), b('2026-10-04'), b('2026-12-19'), b('2026-12-20'), b('2026-12-25'))) === '100000000012', 'weeks run Sunday to Saturday, twelve of them');
  ok(s(b('2026-12-24', '09:00', 'cancelled'), b('2026-12-24', '10:00', 'wait'), b('2026-12-25', '11:30'), b('2026-12-26')).total === 0, 'only classes that ended, not cancelled ones or a waitlist');
  ok(s(b('2026-12-14'), b('2026-12-07')).streak === 2 && s(b('2026-12-21'), b('2026-12-14')).streak === 2 && s(b('2026-12-07')).streak === 0, "the current week doesn't break a streak before it is over, a skipped one does");
}

console.log('Texts of the site');
{
  const st = { cancelHours: 7, name: 'סטודיו', address: 'רחוב 1' }, all = Object.values(DEFAULT_TEXTS).map((t) => fillText(t, st)).join(' ');
  ok(!/[{}]/.test(all) && all.includes('עד 7 שעות') && all.includes('ברוכים הבאים לסטודיו') && fillText(policyText((f, m) => m, false), st).includes('הראשון ברשימת'), 'the settings are filled into the texts');
  ok(textToSave('policy', ` ${DEFAULT_TEXTS.policy}\r\n`) === '' && textToSave('policy', ' ') === '' && textToSave('policy', 'א\r\nב') === 'א\nב', 'an untouched or emptied text follows the original');
}

console.log('Class styles');
{
  const L = parseStyles(' איינגאר, ויניאסה,, איינגאר ,יין'), of = (style, name = 'שיעור', list = L) => styleFor({ style, name }, list).label;
  ok(L.join() === 'איינגאר,ויניאסה,יין' && of('', 'איינגאר ערב') === 'איינגאר' && of('איינגאר') === 'איינגאר' && of('', 'אשטנגה') === 'ויניאסה', 'the list from the settings, and a style found in the name');
  ok(of('vinyasa') === 'ויניאסה' && of('other', 'יין יוגה') === 'יוגה' && of('', 'האטה יוגה') === 'יוגה' && styleFor({ name: 'האטה יוגה' }).label === 'האטה' && of('ישן') === 'ישן', 'old classes keep their style, and one taken off the list is no longer guessed');
}

console.log('Firestore rules');
const rest = (user, method, path, body) => fetch(`${FS}/${path}`, { method, headers: { authorization: `Bearer ${user.token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
ok((await rest(A, 'PATCH', `classes/hack${run}`, { fields: { name: { stringValue: 'x' } } })).status === 403, 'member cannot write the timetable');
ok((await rest(A, 'PATCH', 'settings/messages', { fields: { class_booked: { booleanValue: false } } })).status === 403, 'member cannot switch messages off');
ok((await rest(A, 'GET', `members/${B.uid}`)).status === 403, "member cannot read another member's balance");
ok((await rest(A, 'GET', `chats/${phones.a}`)).status === 403 && (await rest(A, 'GET', 'bot/config')).status === 403 && (await rest(admin, 'GET', `chats/${phones.a}`)).status === 200, 'WhatsApp chats are readable by admins only');
ok((await rest(A, 'GET', `members/${A.uid}`)).status === 200, 'member can read own balance');
ok((await rest(A, 'PATCH', `members/${A.uid}?updateMask.fieldPaths=credits`, { fields: { credits: { integerValue: '999' } } })).status === 403, 'member cannot change own credits');
ok((await rest(A, 'GET', `orders/${order}`)).status === 200, 'member can read own order');
ok((await rest(B, 'GET', `orders/${order}`)).status === 403, "member cannot read another member's order");
ok((await rest(admin, 'PATCH', `members/${A.uid}?updateMask.fieldPaths=credits`, { fields: { credits: { integerValue: '7' } } })).status === 200, 'admin can correct a balance');
const setNotifs = (u, fields) => rest(u, 'PATCH', `members/${A.uid}?updateMask.fieldPaths=notifs`, { fields: { notifs: { mapValue: { fields } } } });
ok((await setNotifs(A, { class_booked: { booleanValue: true }, reminders: { arrayValue: { values: [{ integerValue: '3' }] } } })).status === 200 && (await setNotifs(B, {})).status === 403
  && (await setNotifs(A, { customer_waiting: { booleanValue: false } })).status === 403 && (await setNotifs(A, { reminders: { stringValue: 'x' } })).status === 403, 'member chooses her own messages, only hers and only the known ones');
const setPunches = (u) => rest(u, 'PATCH', `members/${A.uid}?updateMask.fieldPaths=punches`, { fields: { punches: { integerValue: '4' } } });
ok((await setPunches(A)).status === 403 && (await setPunches(admin)).status === 200, 'admin can correct the classes counted towards a free one, a member cannot');

console.log(`\n${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
