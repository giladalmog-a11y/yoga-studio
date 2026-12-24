// Outgoing WhatsApp messages, through 360dialog (the studio's number, 050-2405854).
// A message the studio starts must use a template that Meta approved; answers within 24 hours are free text (sendText).
//
// WHATSAPP_TEMPLATES: comma-separated names of the templates that are switched on. Anything else is marked 'skipped'.
// Texts: docs/whatsapp-templates.json. Status and submitting: scripts/wa-templates.mjs.
// The key is the D360_API_KEY secret. D360_BASE_URL is only for tests.

export const isOn = (name) => (process.env.WHATSAPP_TEMPLATES || '').split(',').map((s) => s.trim()).includes(name);

// 360dialog refuses messages that leave at nearly the same moment (429 "Too many requests for one number"; seen 2026-12-24, not in
// their docs). A refused message was not sent, so trying again is safe. The random part spreads out messages queued together.
const RETRY_MS = [1500, 3000, 6000, 10000, 15000];

/** POSTs a message to 360dialog. Returns { ok, id?, error? }; never throws. */
async function post(phoneE164, content, key) {
  for (const ms of RETRY_MS) {
    const r = await postOnce(phoneE164, content, key);
    if (r.ok || !r.busy) return r;
    await new Promise((done) => setTimeout(done, ms * (0.6 + Math.random() * 0.8)));
  }
  return postOnce(phoneE164, content, key);
}
async function postOnce(phoneE164, content, key) {
  key = (key || '').trim(); // the stored secret ends with a newline
  if (!key) return { ok: false, error: 'missing D360_API_KEY' };
  try {
    const r = await fetch(`${process.env.D360_BASE_URL || 'https://waba-v2.360dialog.io'}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'D360-API-KEY': key },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: phoneE164.replace('+', ''), ...content }),
    });
    const j = await r.json().catch(() => ({}));
    const id = j.messages?.[0]?.id;
    return r.ok && id ? { ok: true, id } : { ok: false, busy: r.status === 429, error: `${r.status} ${JSON.stringify(j).slice(0, 300)}` };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 300) };
  }
}

/** Free text. Allowed only within 24 hours of the customer's last message. */
export const sendText = (phoneE164, body, key) => post(phoneE164, { type: 'text', text: { body, preview_url: false } }, key);

/** Sends an approved template. Returns { ok, id?, error?, skipped? }; never throws. */
export async function sendTemplate(phoneE164, template, params, key) {
  if (!isOn(template)) return { ok: false, skipped: true };
  return post(phoneE164, {
    type: 'template',
    template: {
      name: template, language: { code: template.endsWith('_en') ? 'en' : 'he' },
      components: [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: String(text).replace(/\s+/g, ' ').trim() || '-' })) }],
    },
  }, key);
}
