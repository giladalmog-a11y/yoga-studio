// Israeli mobile numbers: accept 050-1234567, 0501234567, +972501234567, 972501234567.
export function toE164(input) {
  const digits = String(input || '').replace(/[^\d+]/g, '');
  let d = digits.replace(/^\+/, '');
  if (d.startsWith('972')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  if (!/^5\d{8}$/.test(d)) return null;
  return '+972' + d;
}

export function toLocal(e164) {
  const m = /^\+972(5\d{8})$/.exec(e164 || '');
  return m ? '0' + m[1] : '';
}
