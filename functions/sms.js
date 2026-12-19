// Outgoing SMS. The rest of the code writes a doc to `notifications`; the trigger in
// index.js calls send() and records the result on that doc.
//
// SMS_PROVIDER: none (default: nothing is sent, the doc is marked 'skipped') | inforu
//   inforu needs INFORU_USER, INFORU_TOKEN and SMS_SENDER (an approved sender name or number).

const PROVIDER = () => (process.env.SMS_PROVIDER || 'none').toLowerCase();

export const smsEnabled = () => PROVIDER() !== 'none';

/** Sends one SMS. Returns { ok, id?, error? }; never throws. */
export async function send(phoneE164, text) {
  const p = PROVIDER();
  if (p === 'none') return { ok: false, skipped: true };
  if (p === 'inforu') return inforu(phoneE164, text);
  return { ok: false, error: `unknown SMS_PROVIDER ${p}` };
}

// InforU REST API v2. VERIFY against InforU's docs/account before going live:
// endpoint, Basic auth as user:token, and the request/response shape below.
async function inforu(phoneE164, text) {
  const { INFORU_USER: user, INFORU_TOKEN: token, SMS_SENDER: sender } = process.env;
  if (!user || !token || !sender) return { ok: false, error: 'missing INFORU_USER / INFORU_TOKEN / SMS_SENDER' };
  const phone = phoneE164.startsWith('+972') ? '0' + phoneE164.slice(4) : phoneE164.replace('+', '');
  try {
    const r = await fetch('https://capi.inforu.co.il/api/v2/SMS/SendSms', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from(`${user}:${token}`).toString('base64') },
      body: JSON.stringify({ Data: { Message: text, Recipients: [{ Phone: phone }], Settings: { Sender: sender } } }),
    });
    const j = await r.json().catch(() => ({}));
    const ok = r.ok && (j.StatusId === 1 || j.Status === 1 || /success/i.test(j.StatusDescription || ''));
    return ok ? { ok: true, id: String(j.RequestId || j.Data?.RequestId || '') } : { ok: false, error: `${r.status} ${JSON.stringify(j).slice(0, 300)}` };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 300) };
  }
}
