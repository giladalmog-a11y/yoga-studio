import { parsePhoneNumberFromString } from 'libphonenumber-js/min';

/** Any valid number as E.164. Numbers without a country code are read as Israeli. */
export function toE164(input, defaultCountry = 'IL') {
  const p = parsePhoneNumberFromString(String(input || '').trim().replace(/^00/, '+'), defaultCountry);
  return p && p.isValid() ? p.number : null;
}

/** Israeli national digits (0501234567), as Grow's payment page expects; '' for other countries. */
export function toLocal(e164) {
  const p = parsePhoneNumberFromString(e164 || '');
  return p && p.country === 'IL' ? p.formatNational().replace(/\D/g, '') : '';
}
