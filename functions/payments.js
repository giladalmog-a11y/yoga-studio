// Payment providers. The rest of the code only calls:
//   create({ order, product, member, notifyUrl, successUrl, cancelUrl }) -> { url, processId, processToken }
//   parseNotify(req) -> { paid, processId, sum, transactionId, raw }
//   approve(raw)     -> after a paid notification has been applied (Grow requires it); true when they confirmed it
//
// Never credit a member on the notification alone: index.js also checks the
// per-order secret in the notify URL, the process id and the amount.

import { toLocal } from './phone.js';

const env = (k, d = '') => process.env[k] ?? d;
const isEmulator = () => process.env.FUNCTIONS_EMULATOR === 'true';

/* ------------------------------------------------------------------ mock -- */
// Local testing only: a fake checkout page (web/pay-mock.html) posts the notification.
const mock = {
  name: 'mock',
  async create({ order }) {
    if (!isEmulator()) throw new Error('The mock payment provider only runs in the local emulator.');
    const processId = 'mock-' + order.id;
    const q = new URLSearchParams({ order: order.id, key: order.key, sum: String(order.sum), pid: processId, desc: order.productName });
    return { url: `${env('PUBLIC_URL', 'http://localhost:5173')}/pay-mock.html?${q}`, processId, processToken: '' };
  },
  async parseNotify(req) {
    if (!isEmulator()) return { paid: false };
    const b = req.body || {};
    return { paid: String(b.status) === '1', processId: String(b.processId || ''), sum: Number(b.sum), transactionId: 'mock-tx-' + Date.now(), raw: b };
  },
  async approve(raw) { return !raw.failApprove; },
};

/* ------------------------------------------------------------------ Grow -- */
// Docs: https://developers.grow.business (formerly grow-il.readme.io)
// Verified from the docs: endpoint paths, multipart/form-data, the
// createPaymentProcess request fields and the approveTransaction field list.
// Production base URL: https://secure.meshulam.co.il (docs: "Transition to Production").
// Wallet mode: createPaymentProcess returns data.authCode; the site opens Grow's wallet with it.
const growBase = () => env('GROW_BASE_URL', 'https://sandbox.meshulam.co.il');

// Grow rejects "special characters" in any parameter.
const clean = (s) => String(s || '').replace(/[^\p{L}\p{N} .\-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);

async function growPost(path, fields) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== '') f.append(k, String(v));
  const r = await fetch(growBase() + path, { method: 'POST', body: f });
  const text = await r.text();
  try { return JSON.parse(text); } catch { return { status: 0, err: text.slice(0, 300) }; }
}

/** Grow posts form fields: status=1 at the top, the transaction under data[...]
 * (data[status] is the Hebrew word "שולם", data[statusCode] is 2 when paid).
 * Returns the flattened data fields plus the top-level status as topStatus. */
async function readBody(req) {
  let b = req.body;
  const type = String(req.headers['content-type'] || '');
  if (type.startsWith('multipart/form-data') && req.rawBody) {
    const fd = await new Response(req.rawBody, { headers: { 'content-type': type } }).formData();
    b = Object.fromEntries(fd.entries());
  }
  b = b && typeof b === 'object' ? b : {};
  const out = { topStatus: b.status };
  for (const [k, v] of Object.entries(b)) {
    const m = /^data\[(\w+)\]$/.exec(k);
    if (m) out[m[1]] = v;
    else if (k === 'data' && v && typeof v === 'object') Object.assign(out, v);
    else if (!(k in out)) out[k] = v;
  }
  return out;
}

const APPROVE_FIELDS = ['transactionId', 'transactionToken', 'transactionTypeId', 'paymentType', 'sum', 'firstPaymentSum',
  'periodicalPaymentSum', 'paymentsNum', 'allPaymentsNum', 'paymentDate', 'asmachta', 'description', 'fullName',
  'payerPhone', 'payerEmail', 'cardSuffix', 'cardType', 'cardTypeCode', 'cardBrand', 'cardBrandCode', 'cardExp',
  'processId', 'processToken'];

const grow = {
  name: 'grow',
  async create({ order, product, member, notifyUrl, successUrl, cancelUrl }) {
    const j = await growPost('/api/light/server/1.0/createPaymentProcess', {
      pageCode: env('GROW_PAGE_CODE'),
      userId: env('GROW_USER_ID'),
      sum: order.sum,
      description: clean(product.name),
      'pageField[fullName]': clean(member.name),
      // Grow documents this as an Israeli mobile. VERIFY how Grow handles members with foreign numbers
      // (toLocal returns '' for them, so the payer types a phone on Grow's page, if Grow allows that).
      'pageField[phone]': toLocal(member.phone),
      'pageField[email]': member.email || '',
      successUrl, cancelUrl, notifyUrl,
      // Wallet: one payment only for now (no installments).
      paymentNum: 1,
      chargeType: 1,
      cField1: order.id,
    });
    // Wallet pageCode: { status: 1, data: { processId, processToken, authCode } }; a regular page code returns data.url.
    const d = j && j.data;
    if (String(j?.status) !== '1' || !(d?.authCode || d?.url)) {
      throw new Error('Grow createPaymentProcess failed: ' + JSON.stringify(j?.err || j).slice(0, 300));
    }
    return { url: d.url || '', authCode: d.authCode || '', env: growBase().includes('sandbox') ? 'DEV' : 'PRODUCTION',
      processId: String(d.processId ?? ''), processToken: String(d.processToken ?? '') };
  },
  async parseNotify(req) {
    const d = await readBody(req);
    // Paid = data[statusCode] 2 (docs example), with the top-level status 1 as a fallback when statusCode is absent.
    const code = d.statusCode !== undefined ? String(d.statusCode) : '';
    const paid = !!d.transactionId && (code ? code === '2' : String(d.topStatus) === '1');
    return { paid, processId: String(d.processId ?? ''), sum: Number(d.sum), transactionId: String(d.transactionId ?? ''), raw: d };
  },
  async approve(raw) {
    const fields = { pageCode: env('GROW_PAGE_CODE') };
    for (const k of APPROVE_FIELDS) if (raw[k] !== undefined) fields[k] = raw[k];
    const j = await growPost('/api/light/server/1.0/approveTransaction', fields);
    const ok = String(j?.status) === '1';
    if (!ok) console.warn('Grow approveTransaction did not confirm', JSON.stringify(j).slice(0, 300));
    return ok;
  },
};

const providers = { mock, grow };

/** null when online payments are not configured (PAYMENT_PROVIDER unset or 'none'). */
export function provider() {
  const name = env('PAYMENT_PROVIDER', 'none');
  if (name === 'none') return null;
  const p = providers[name];
  if (!p) throw new Error('Unknown PAYMENT_PROVIDER');
  return p;
}
