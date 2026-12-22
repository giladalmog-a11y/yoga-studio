// Grow's Wallet SDK: the payment form opens over the site.
// growPayment.init() returns before the SDK is ready: it loads the real runtime (window.growRuntime) in the
// background, and that then loads its own layout. Opening too early fails at once through onError, so we wait
// for the runtime and ask again while it says it isn't initialized.
const SRC = 'https://cdn.meshulam.co.il/sdk/gs.min.js';
const NOT_READY = /not initialized|was not loaded/i;
const LOAD_ERR = 'לא הצלחנו לטעון את טופס התשלום. נסי שוב.';
const WAIT = 15000;

let script = null, env = '', cur = null; // cur: { authCode, orderId, until, opened, on }

const loadScript = () => (script ||= new Promise((res, rej) => {
  const sc = document.createElement('script');
  sc.src = SRC; sc.async = true;
  sc.onload = () => res();
  sc.onerror = () => { script = null; rej(new Error(LOAD_ERR)); };
  document.head.appendChild(sc);
}));

const render = () => window.growPayment.renderPaymentOptions(cur.authCode);

function failed(kind, r) {
  const msg = String(r?.message || (typeof r === 'string' ? r : ''));
  if (cur && !cur.opened && NOT_READY.test(msg) && Date.now() < cur.until) { setTimeout(() => cur && !cur.opened && render(), 300); return; }
  console.error('Grow wallet', kind, r);
  // Grow's own messages are in Hebrew; anything else is technical and doesn't help her.
  cur?.on.fail(/[א-ת]/.test(msg) ? msg : cur.opened ? 'התשלום נכשל' : LOAD_ERR);
}

const events = {
  onSuccess: () => { const c = cur; cur = null; c?.on.success(c.orderId); },
  onFailure: (r) => failed('failure', r),
  onError: (r) => failed('error', r),
  onTimeout: () => { const c = cur; cur = null; c?.on.fail('פג תוקף טופס התשלום. אפשר לנסות שוב.'); },
  onWalletChange: (state) => { if (cur && /open/i.test(String(state?.state ?? state))) cur.opened = true; },
};

/** Opens the wallet for a payment the server has just created. on: { success(orderId), fail(text) }. */
export async function openWallet({ authCode, orderId, environment, on }) {
  await loadScript();
  if (env !== environment) { env = environment; window.growPayment.init({ environment, version: 1, events }); }
  const until = Date.now() + WAIT;
  while (!window.growRuntime) {
    if (Date.now() > until) { env = ''; throw new Error(LOAD_ERR); }
    await new Promise((r) => setTimeout(r, 100));
  }
  cur = { authCode, orderId, until, opened: false, on };
  render();
}
