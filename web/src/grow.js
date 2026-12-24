// Grow's Wallet SDK: the payment form opens over the site.
// growPayment.init() returns before the SDK is ready: it loads the real runtime (window.growRuntime) in the
// background, and that then loads its own layout. Opening too early fails at once through onError, so we wait
// for the runtime and ask again while it says it isn't initialized.
const SRC = 'https://cdn.meshulam.co.il/sdk/gs.min.js';
const NOT_READY = /not initialized|was not loaded/i;
import { g } from './gender.js';
const loadErr = () => `לא הצלחנו לטעון את טופס התשלום. ${g('נסי', 'נסה')} שוב.`;
const WAIT = 15000;

let script = null, env = '', initAt = 0;
let cur = null; // the payment on its way: { authCode, orderId, until, opened, on, resolve, reject }

const loadScript = () => (script ||= new Promise((res, rej) => {
  const sc = document.createElement('script');
  sc.src = SRC; sc.async = true;
  sc.onload = () => res();
  sc.onerror = () => { script = null; sc.remove(); rej(new Error(loadErr())); };
  document.head.appendChild(sc);
}));

const render = () => window.growPayment.renderPaymentOptions(cur.authCode);
// The page behind the form must not scroll (site.css). Tied to Grow's own open/close events.
const lockPage = (on) => document.documentElement.classList.toggle('wallet-open', on);

function failed(kind, r) {
  const msg = String(r?.message || (typeof r === 'string' ? r : ''));
  if (cur && !cur.opened && NOT_READY.test(msg) && Date.now() < cur.until) { setTimeout(() => cur && !cur.opened && render(), 300); return; }
  console.error('Grow wallet', kind, r);
  if (!cur) return;
  // Grow's own messages are in Hebrew; anything else is technical and doesn't help her.
  const text = /[א-ת]/.test(msg) ? msg : cur.opened ? 'התשלום נכשל' : loadErr();
  if (cur.opened) cur.on.fail(text);
  else { const c = cur; cur = null; c.reject(new Error(text)); }
}

const events = {
  onSuccess: () => { const c = cur; cur = null; c?.on.success(c.orderId); },
  onFailure: (r) => failed('failure', r),
  onError: (r) => failed('error', r),
  onTimeout: () => { const c = cur; cur = null; c?.on.fail('פג תוקף טופס התשלום. אפשר לנסות שוב.'); },
  onWalletChange: (state) => {
    lockPage(state === 'open');
    if (state === 'open' && cur) { cur.opened = true; cur.resolve(true); }
  },
};

function init(environment) {
  // Grow's loader keeps a runtime it already has, even one of the other environment: drop it first.
  if (env && env !== environment) window.growRuntime = undefined;
  env = environment; initAt = Date.now();
  window.growPayment.init({ environment, version: 1, events });
}

/** Loads Grow's code ahead of time, when a purchase is likely, so the form opens sooner. */
export async function warmUpWallet(environment) {
  if (!environment || env) return;
  try { await loadScript(); if (!env) init(environment); } catch { /* openWallet tries again and reports */ }
}

/** Opens the wallet for a payment the server has just created. Resolves true once the form is on the screen,
 *  false if she gave up meanwhile (wanted() is false); rejects if it can't open.
 *  on: { success(orderId), fail(text) } for what happens inside the form. */
export async function openWallet({ authCode, orderId, environment, on, wanted = () => true }) {
  await loadScript();
  if (env !== environment || (!window.growRuntime && Date.now() - initAt > 5000)) init(environment);
  const until = Date.now() + WAIT;
  while (!window.growRuntime) {
    if (Date.now() > until) { env = ''; throw new Error(loadErr()); }
    if (!wanted()) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!wanted()) return false;
  return new Promise((resolve, reject) => {
    cur = { authCode, orderId, until, opened: false, on, resolve, reject };
    render();
    // No answer at all: free the page. The payment stays current, in case the form still comes up.
    setTimeout(() => reject(new Error(loadErr())), 30_000);
  });
}
