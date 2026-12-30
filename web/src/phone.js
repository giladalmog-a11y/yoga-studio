// Phone input with a country dial-code picker. The country is guessed from the
// device: an Israeli or Hebrew locale, then the timezone, then the language region; Israel otherwise.
import { parsePhoneNumberFromString, getCountries, getCountryCallingCode } from 'libphonenumber-js/min';
import { esc } from './util.js';

const regionName = (() => { try { const d = new Intl.DisplayNames(['he'], { type: 'region' }); return (c) => d.of(c) || c; } catch { return (c) => c; } })();
const flag = (cc) => String.fromCodePoint(...[...cc].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));

// Timezone → country for where most customers are likely to come from.
const TZ = {
  'Asia/Jerusalem': 'IL', 'Asia/Tel_Aviv': 'IL', 'Asia/Hebron': 'PS', 'Asia/Gaza': 'PS',
  'Europe/London': 'GB', 'Europe/Dublin': 'IE', 'Europe/Paris': 'FR', 'Europe/Berlin': 'DE', 'Europe/Madrid': 'ES',
  'Europe/Rome': 'IT', 'Europe/Amsterdam': 'NL', 'Europe/Brussels': 'BE', 'Europe/Zurich': 'CH', 'Europe/Vienna': 'AT',
  'Europe/Lisbon': 'PT', 'Europe/Athens': 'GR', 'Europe/Warsaw': 'PL', 'Europe/Prague': 'CZ', 'Europe/Budapest': 'HU',
  'Europe/Bucharest': 'RO', 'Europe/Sofia': 'BG', 'Europe/Kiev': 'UA', 'Europe/Kyiv': 'UA', 'Europe/Moscow': 'RU',
  'Europe/Minsk': 'BY', 'Europe/Istanbul': 'TR', 'Asia/Nicosia': 'CY', 'Europe/Stockholm': 'SE', 'Europe/Oslo': 'NO',
  'Europe/Copenhagen': 'DK', 'Europe/Helsinki': 'FI', 'Asia/Dubai': 'AE', 'Africa/Cairo': 'EG', 'Asia/Amman': 'JO',
  'Africa/Johannesburg': 'ZA', 'Asia/Kolkata': 'IN', 'Asia/Bangkok': 'TH', 'Asia/Tokyo': 'JP', 'Asia/Shanghai': 'CN',
  'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'America/Toronto': 'CA', 'America/Vancouver': 'CA',
  'America/Sao_Paulo': 'BR', 'America/Argentina/Buenos_Aires': 'AR', 'America/Mexico_City': 'MX',
};

const ALL = getCountries();
const TOP = ['IL', 'US', 'GB', 'FR', 'RU', 'UA', 'DE', 'CA', 'AU'];
const OPTIONS = [...TOP.filter((c) => ALL.includes(c)), ...ALL.filter((c) => !TOP.includes(c)).sort((a, b) => regionName(a).localeCompare(regionName(b), 'he'))];

export function guessCountry() {
  // Hebrew or an Israeli locale wins over the timezone: Israelis abroad keep +972.
  const langs = navigator.languages || [navigator.language];
  if (langs.some((l) => /^(he|iw)\b|-IL\b/i.test(l || ''))) return 'IL';
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (TZ[tz]) return TZ[tz];
    if (tz?.startsWith('America/') && !/Sao_Paulo|Argentina|Mexico|Bogota|Lima|Santiago|Caracas/.test(tz)) return 'US';
  } catch { /* no Intl timezone */ }
  for (const l of navigator.languages || [navigator.language]) {
    const m = /-([A-Z]{2})\b/.exec(l || '');
    if (m && ALL.includes(m[1])) return m[1];
  }
  return 'IL';
}

/** <option>s of all countries, for a plain country field. */
export const countryOptions = (cc) => OPTIONS.map((c) => `<option value="${c}"${c === cc ? ' selected' : ''}>${esc(regionName(c))}</option>`).join('');
export const countryName = regionName;
/** A saved number as it is dialled at home, without the country code, and its country. */
export function homeNumber(e164) {
  const p = parsePhoneNumberFromString(e164 || '');
  return p ? { number: p.formatNational(), country: p.country || 'IL' } : { number: e164 || '', country: 'IL' };
}

const label = (cc) => `${flag(cc)} +${getCountryCallingCode(cc)}`;

/** HTML for a phone field. Call bindPhone(id) after it is in the page. */
export function phoneField(id, { label: text = 'מספר נייד', value = '' } = {}) {
  const p = value ? parsePhoneNumberFromString(value) : null;
  const cc = p?.country || guessCountry();
  const national = p ? p.formatNational() : '';
  return `<label for="${id}">${esc(text)}</label>
    <div class="tel">
      <span class="cc"><span id="${id}CcShow" aria-hidden="true">${label(cc)}</span>
        <select id="${id}Cc" aria-label="קידומת מדינה">${OPTIONS.map((c) => `<option value="${c}" ${c === cc ? 'selected' : ''}>${flag(c)} ${esc(regionName(c))} +${getCountryCallingCode(c)}</option>`).join('')}</select></span>
      <input id="${id}" type="tel" inputmode="tel" autocomplete="tel-national" dir="ltr" placeholder="${cc === 'IL' ? '050-0000000' : ''}" value="${esc(national)}">
    </div>`;
}

export function bindPhone(id) {
  const sel = document.getElementById(id + 'Cc'), input = document.getElementById(id);
  sel.addEventListener('change', () => {
    document.getElementById(id + 'CcShow').textContent = label(sel.value);
    input.placeholder = sel.value === 'IL' ? '050-0000000' : '';
    input.focus();
  });
  // A pasted international number (+44...) sets the country itself.
  input.addEventListener('change', () => {
    const v = input.value.trim();
    if (!v.startsWith('+') && !v.startsWith('00')) return;
    const p = parsePhoneNumberFromString(v.replace(/^00/, '+'));
    if (p?.country) { sel.value = p.country; sel.dispatchEvent(new Event('change')); input.value = p.formatNational(); }
  });
}

/** E.164 (+972501234567) or null if the number isn't valid for the chosen country. */
export function readPhone(id) {
  const v = document.getElementById(id).value.trim().replace(/^00/, '+');
  const cc = document.getElementById(id + 'Cc').value;
  const p = parsePhoneNumberFromString(v, cc);
  return p && p.isValid() ? p.number : null;
}

/** Display form: national for Israel (050-123-4567), international otherwise. */
export function formatPhone(e164) {
  const p = e164 ? parsePhoneNumberFromString(e164) : null;
  if (!p) return e164 || '';
  return p.country === 'IL' ? p.formatNational() : p.formatInternational();
}
