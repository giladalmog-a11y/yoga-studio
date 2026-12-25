// When to send class reminders: the rows of times under the reminder's switch, in the admin site (everyone's default) and in the
// personal area (her own). reminderTimes in functions/messages.js reads the saved list.
import { esc } from './util.js';

/** Messages that go out only once Meta approves them (and WHATSAPP_TEMPLATES has them). */
export const AT_META = ['welcome', 'class_reminder_soon', 'free_class'];

const OPTS = [['evening', 'בערב שלפני'], [1, 'שעה לפני השיעור'], [2, 'שעתיים לפני השיעור'], ...[3, 4, 6, 8, 12, 24].map((n) => [n, `${n} שעות לפני השיעור`]), [48, 'יומיים לפני השיעור']];
const MAX = 4;
const EVENINGS = Array.from({ length: 12 }, (_, i) => `${16 + (i >> 1)}:${i % 2 ? '30' : '00'}`);
const kindOf = (r) => (typeof r === 'string' ? 'evening' : r), eveningOf = (r) => r.split(' ')[1] || '19:00'; // 'evening 20:30'; plain 'evening' = 19:00
/** Sent with the text that says "tomorrow", which is approved; the other times need class_reminder_soon. */
const ready = (k) => k === 'evening' || k === 24 || !AT_META.includes('class_reminder_soon');

/** `save(list)` stores it (rejects = goes back), `fail(msg)` shows why it didn't. An added row is saved once a time is chosen.
 *  `onlyReady` offers only times that are really sent today. */
export function reminderPicker(box, { save, fail, onlyReady = false }) {
  let list = [], adding = false, saving = false;
  function draw() {
    const kinds = list.map(kindOf), dis = saving ? ' disabled' : '';
    const row = (r, i) => {
      const v = kindOf(r), opts = OPTS.filter(([o]) => !onlyReady || ready(o) || o === v);
      return `<div class="rem"><select data-rem="${i}" aria-label="מתי לשלוח תזכורת ${i + 1}"${dis}>${v === null ? '<option value="" selected>בחירת זמן…</option>' : ''}${opts.map(([o, label]) => `<option value="${o}"${o === v ? ' selected' : ''}${o !== v && kinds.includes(o) ? ' disabled' : ''}>${label}</option>`).join('')}</select>${v === 'evening' ? `<select class="at" data-remat="${i}" aria-label="באיזו שעה בערב"${dis}>${EVENINGS.map((t) => `<option${t === eveningOf(r) ? ' selected' : ''}>${t}</option>`).join('')}</select>` : ''}${list.length > 1 || v === null ? `<button type="button" class="ghost" data-remdel="${i}" aria-label="הסרת התזכורת"${dis}>✕</button>` : ''}</div>`;
    };
    const more = list.length < MAX && OPTS.some(([o]) => !kinds.includes(o) && (!onlyReady || ready(o)));
    const html = `${list.map(row).join('')}${adding ? row(null, list.length) : more ? `<button type="button" class="ghost" data-remadd${dis}>+ תזכורת נוספת</button>` : ''}
      ${kinds.some((k) => !ready(k)) ? `<small class="wait">${esc(onlyReady ? 'תזכורות ביום השיעור עצמו, או יומיים לפניו, עוד לא נשלחות. הן יתחילו בקרוב.' : 'תזכורת שיוצאת ביום השיעור עצמו, או יומיים לפניו, מחכה לאישור של וואטסאפ ועוד לא נשלחת.')}</small>` : ''}
      ${onlyReady && !kinds.some((k) => typeof k === 'number') ? '' : '<small>בין 22:00 ל-7:00 לא שולחים: תזכורת שיוצאת בלילה תישלח ב-21:00 בערב שלפני.</small>'}`;
    if (box.innerHTML !== html) box.innerHTML = html;
  }
  async function store(next) {
    const was = list;
    list = next; adding = false; saving = true; fail(''); draw();
    try { await save(next); } catch (e) { list = was; fail(`לא נשמר: ${e.message}`); }
    saving = false; draw();
  }
  return {
    show(saved) { if (!saving) { list = Array.isArray(saved) && saved.length ? saved : ['evening']; draw(); } },
    /** Both return whether the event was theirs. */
    onChange(t) {
      if (t.dataset?.rem) { const v = t.value === 'evening' ? 'evening 19:00' : +t.value, i = +t.dataset.rem; store(i < list.length ? list.map((r, k) => (k === i ? v : r)) : [...list, v]); return true; }
      if (t.dataset?.remat) { store(list.map((r, k) => (k === +t.dataset.remat ? `evening ${t.value}` : r))); return true; }
      return false;
    },
    onClick(t) {
      if (t.dataset.remadd !== undefined) { adding = true; draw(); box.querySelector('.rem:last-of-type select')?.focus(); return true; }
      if (t.dataset.remdel) { const i = +t.dataset.remdel; if (i < list.length) store(list.filter((_, k) => k !== i)); else { adding = false; draw(); } return true; }
      return false;
    },
  };
}
