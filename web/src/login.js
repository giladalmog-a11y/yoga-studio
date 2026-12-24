import { RecaptchaVerifier, signInWithPhoneNumber } from 'firebase/auth';
import { auth } from './fb.js';
import { esc } from './util.js';
import { g } from './gender.js';
import { phoneField, bindPhone, readPhone, formatPhone } from './phone.js';

const errors = () => ({
  'auth/invalid-verification-code': g('הקוד שגוי. בדקי ונסי שוב.', 'הקוד שגוי. בדוק ונסה שוב.'),
  'auth/code-expired': g('הקוד פג תוקף. שלחי קוד חדש.', 'הקוד פג תוקף. שלח קוד חדש.'),
  'auth/too-many-requests': `יותר מדי ניסיונות. ${g('נסי', 'נסה')} שוב מאוחר יותר.`,
  'auth/invalid-phone-number': 'מספר הטלפון לא תקין.',
  'auth/quota-exceeded': `לא ניתן לשלוח SMS כרגע. ${g('נסי', 'נסה')} שוב מאוחר יותר.`,
  'auth/network-request-failed': 'אין חיבור לאינטרנט.',
  'auth/operation-not-allowed': 'לא ניתן לשלוח SMS למדינה הזו. אפשר לפנות לסטודיו.',
  // Google refused to send the SMS (HTTP 503): its anti-abuse layer or the SMS gateway. Not the number's format.
  'auth/error-code:-39': 'לא הצלחנו לשלוח SMS למספר הזה כרגע. אפשר לנסות שוב מאוחר יותר, או לכתוב לנו בוואטסאפ 050-2405854 ונעזור. (קוד 39)',
  'login/check-closed': 'גוגל ביקשה בדיקה קצרה שזה לא רובוט, והיא נסגרה. ' + g('לחצי', 'לחץ') + ' שוב כדי לקבל קוד.',
  'auth/unsupported-first-factor': 'לא ניתן לשלוח SMS למדינה הזו. אפשר לפנות לסטודיו.',
});
// Anything else: say so with the code, so a screenshot from a customer tells us what happened.
const msgOf = (e) => errors()[e.code] || `לא הצלחנו להתחבר. ${g('נסי', 'נסה')} שוב בעוד רגע. (קוד תקלה: ${String(e.code || e.name || '?').replace('auth/', '')})`;
/** Google's robot check gave a token its own server didn't accept. No SMS was sent, so a fresh check is worth one more try. */
const STALE_CHECK = ['auth/invalid-app-credential', 'auth/captcha-check-failed', 'auth/missing-app-credential'];

const challengeOpen = () => [...document.querySelectorAll('iframe[src*="/recaptcha/"][src*="/bframe"]')]
  .some((f) => getComputedStyle(f).visibility === 'visible' && f.getBoundingClientRect().bottom > 0);
/** Rejects if Google's picture puzzle was opened and then closed unsolved. Firebase just keeps waiting then. Call stop() when done. */
function watchChallenge(solved) {
  let seen = false, closedAt = 0, timer;
  const closed = new Promise((_, reject) => {
    timer = setInterval(() => {
      if (solved()) { clearInterval(timer); return; }
      if (challengeOpen()) { seen = true; closedAt = 0; return; }
      if (!seen) return;
      closedAt ||= Date.now();
      if (Date.now() - closedAt > 1500) { clearInterval(timer); reject(Object.assign(new Error('challenge closed'), { code: 'login/check-closed' })); }
    }, 300);
  });
  return { closed, stop: () => clearInterval(timer) };
}

/** Sending the SMS and checking the code each take a few seconds: show that something is happening. */
function waiting(form, btn, label, note) {
  const idle = btn.innerHTML, status = form.querySelector('.lg-wait');
  form.querySelectorAll('input, select').forEach((i) => { i.readOnly = true; });
  btn.disabled = true; btn.classList.add('is-busy');
  btn.innerHTML = `<span class="spin" aria-hidden="true"></span>${esc(label)}`;
  if (status) { status.textContent = note; status.hidden = false; }
  return () => {
    form.querySelectorAll('input, select').forEach((i) => { i.readOnly = false; });
    btn.disabled = false; btn.classList.remove('is-busy'); btn.innerHTML = idle;
    if (status) status.hidden = true;
  };
}

/** Phone + SMS code sign-in form. onAuthStateChanged in the page takes over after success. */
export function mountLogin(el, { title = 'כניסה עם מספר נייד', text = 'נשלח לך קוד חד-פעמי ב-SMS.' } = {}) {
  let verifier = null, box = null, confirmation = null, phone = '';

  // The robot check gets its own element, new for every attempt. Attached to the button it kept hold of it:
  // after one failed attempt the button did nothing until the page was reloaded.
  const resetVerifier = () => { try { verifier?.clear(); } catch { /* already gone */ } verifier = null; box?.remove(); box = null; };
  async function sendCode() {
    resetVerifier();
    box = document.body.appendChild(document.createElement('div'));
    let solved = false;
    verifier = new RecaptchaVerifier(auth, box, { size: 'invisible', callback: () => { solved = true; } });
    const watch = watchChallenge(() => solved);
    try { return await Promise.race([signInWithPhoneNumber(auth, phone, verifier), watch.closed]); } finally { watch.stop(); }
  }

  function stepPhone() {
    el.innerHTML = `<form class="login" id="lgF" novalidate>
      <h2>${esc(title)}</h2><p>${esc(text)}</p>
      <div style="display:grid;gap:4px">${phoneField('lgPhone', { value: phone })}</div>
      <button class="pri" id="lgSend" type="submit">שלחו לי קוד</button>
      <p class="lg-wait" role="status" hidden></p>
      <p class="msg" id="lgMsg"></p></form>`;
    const f = el.querySelector('#lgF'), msg = el.querySelector('#lgMsg'), btn = el.querySelector('#lgSend');
    bindPhone('lgPhone');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      phone = readPhone('lgPhone');
      if (!phone) { msg.textContent = `המספר לא תקין. ${g('בדקי', 'בדוק')} את הקידומת ואת המספר.`; return; }
      msg.textContent = '';
      const done = waiting(f, btn, 'שולחת קוד…', 'רגע, שולחות לך SMS. זה לוקח כמה שניות.');
      try {
        confirmation = await sendCode().catch((err) => {
          if (!STALE_CHECK.includes(err.code)) throw err;
          console.warn('robot check rejected, trying once more', err.code);
          return sendCode();
        });
        stepCode();
      } catch (err) {
        console.error(err);
        msg.textContent = msgOf(err);
        resetVerifier();
        done();
      }
    });
  }

  function stepCode() {
    el.innerHTML = `<form class="login" id="lgF" novalidate>
      <h2>${g('הקלידי', 'הקלד')} את הקוד</h2><p>שלחנו SMS למספר <bdi dir="ltr">${esc(formatPhone(phone))}</bdi></p>
      <label>קוד אימות<input id="lgCode" class="code" inputmode="numeric" autocomplete="one-time-code" dir="ltr"></label>
      <button class="pri" id="lgOk" type="submit">כניסה</button>
      <p class="lg-wait" role="status" hidden></p>
      <p class="msg" id="lgMsg"></p>
      <button class="link" type="button" id="lgBack">שינוי מספר או שליחה מחדש</button></form>`;
    const code = el.querySelector('#lgCode'), msg = el.querySelector('#lgMsg'), btn = el.querySelector('#lgOk');
    code.focus();
    // The SMS reads "123456 is your verification code for lili8yoga.com" and Google doesn't let us change it. Some Android keyboards
    // offer "lili8yoga" as the code because it has a digit. Take only a code: from a whole pasted message too, never from a name.
    code.addEventListener('input', () => {
      const raw = code.value, words = /\p{L}/u.test(raw);
      const v = words ? (/(?:^|\D)(\d{6})(?!\d)/.exec(raw)?.[1] || '') : raw.replace(/\D/g, '').slice(0, 6);
      if (v !== raw) code.value = v;
      msg.textContent = words && !v ? `זה שם האתר ולא הקוד. ${g('הקלידי', 'הקלד')} את 6 הספרות מההודעה.` : '';
    });
    el.querySelector('#lgBack').onclick = () => { resetVerifier(); stepPhone(); };
    el.querySelector('#lgF').addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = code.value.replace(/\D/g, '');
      if (v.length !== 6) { msg.textContent = 'הקוד הוא 6 ספרות'; return; }
      msg.textContent = '';
      const back = el.querySelector('#lgBack');
      back.hidden = true;
      const done = waiting(el.querySelector('#lgF'), btn, 'בודקת את הקוד…', 'רגע, מאמתות את הקוד.');
      try {
        await confirmation.confirm(v);
        // Close the form right away; the page fills this box once the account loads.
        el.innerHTML = `<p class="loading"><span class="spin" aria-hidden="true"></span>${g('מתחברת', 'מתחבר')}…</p>`;
      } catch (err) { msg.textContent = msgOf(err); done(); back.hidden = false; code.select(); }
    });
  }

  stepPhone();
}
