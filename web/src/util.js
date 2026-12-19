export const TZ = 'Asia/Jerusalem';
export const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const pad = (n) => String(n).padStart(2, '0');

/** Today in the studio's timezone, as YYYY-MM-DD. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
export function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function dow(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
export const fmt = (s) => (s ? `${+s.slice(8, 10)}.${+s.slice(5, 7)}` : '–');
export const fmtFull = (s) => (s ? `${+s.slice(8, 10)}.${+s.slice(5, 7)}.${s.slice(2, 4)}` : '–');
export const endT = (t, m) => { const [h, mm] = t.split(':').map(Number); const x = h * 60 + mm + m; return `${pad(Math.floor(x / 60) % 24)}:${pad(x % 60)}`; };
export const rng = (a, b) => `<bdi dir="ltr">${esc(a)}–${esc(b)}</bdi>`;
export const money = (n) => '₪' + Number(n || 0).toLocaleString('he-IL');

function offset(ts) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ts;
}
export function studioEpoch(date, time) {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - offset(guess);
  const o2 = offset(t);
  if (guess - o2 !== t) t = guess - o2;
  return t;
}
export const dateOfTs = (ts) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ts));
export const timeOfTs = (ts) => new Intl.DateTimeFormat('he-IL', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(new Date(ts));

export function toE164(input) {
  let d = String(input || '').replace(/\D/g, '');
  if (d.startsWith('972')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^5\d{8}$/.test(d) ? '+972' + d : null;
}
export const toLocal = (e) => { const m = /^\+972(5\d)(\d{7})$/.exec(e || ''); return m ? `0${m[1]}-${m[2]}` : e || ''; };

let toastTimer;
export function toast(text) {
  let el = $('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); document.body.append(el); }
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 5000);
}

/** Opens the page's <dialog id="dlg"> with a title band and body HTML. */
export function openDialog(title, sub, body, onClose) {
  const d = $('dlg');
  d.innerHTML = `<div class="dh"><div><h2>${esc(title)}</h2>${sub ? `<p>${sub}</p>` : ''}</div><button type="button" data-close aria-label="סגירה">✕</button></div><div class="db">${body}</div>`;
  d.onclose = () => { onClose?.(); d.onclose = null; };
  if (!d.open) d.showModal();
  return d;
}
export const closeDialog = () => $('dlg').open && $('dlg').close();
document.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeDialog(); });

/** Runs an async action with its button disabled; shows the error in msgEl or a toast. */
export async function busy(btn, fn, msgEl) {
  if (btn?.disabled) return;
  if (btn) btn.disabled = true;
  if (msgEl) msgEl.textContent = '';
  try { return await fn(); } catch (e) {
    if (msgEl) msgEl.textContent = e.message; else toast(e.message);
    throw e;
  } finally { if (btn && btn.isConnected) btn.disabled = false; }
}
