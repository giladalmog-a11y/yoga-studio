import { $, esc, DAYS, today, addDays, dow, endT, rng, money, fmt, fmtFull } from '../web/src/util.js';
import * as X from './store.js';
import { icon } from './icons.js';
import { area, bindPlots, spark, bars, rings } from './charts.js';

const SHORT = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'];
const U = { tab: 'today', day: null, teacher: 'all', journal: 'month', month: today().slice(0, 7), week: X.weekStart(today()), period: 'all', table: false, moreEval: false, sheet: null, pending: null };
const guest = () => X.D.who === 'guest';
/** Words by how she asked to be addressed: feminine, masculine, or wording that avoids both. */
const g = (f, m, n) => (guest() || X.D.prefs.lang === 'n' ? n : X.D.prefs.lang === 'm' ? m : f);
const first = () => X.D.name.split(' ')[0];
const long = (d) => new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z'));
const monthYear = (m) => new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(m + '-15T12:00:00Z'));
const when = (d) => (d === today() ? 'היום' : d === addDays(today(), 1) ? 'מחר' : d === addDays(today(), -1) ? 'אתמול' : `יום ${DAYS[dow(d)]}, ${long(d)}`);
const n1 = (x) => String(Math.round(x * 10) / 10);
/** 45 → "45 דק׳", 90 → "1.5 שעות" */
const dur = (min) => (min < 60 ? `${Math.round(min)} דק׳` : min === 60 ? 'שעה' : min === 120 ? 'שעתיים' : `${n1(min / 60)} שעות`);
const classesN = (n) => (n === 1 ? 'שיעור אחד' : `${n} שיעורים`);
const seg = (name, value, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-act="${name}" data-v="${v}" aria-pressed="${v === value}">${l}</button>`).join('')}</div>`;
const card = (body, cls = '') => `<div class="card ${cls}">${body}</div>`;
const h2 = (t, ic, sub) => `<h2>${ic ? icon(ic, 24) : ''}<span>${t}</span></h2>${sub ? `<p class="sub">${sub}</p>` : ''}`;
const link = (act, label, extra = '') => `<button type="button" class="link" data-act="${act}" ${extra}>${label}</button>`;
const sw = (key, label, sub) => `<label class="switch"><input type="checkbox" role="switch" data-pref="${key}" ${X.D.prefs[key] ? 'checked' : ''}><i></i><span>${label}${sub ? `<small>${sub}</small>` : ''}</span></label>`;
const step = (key, label, text) => `<div class="stepper"><span>${label}</span><div><button type="button" data-act="goal" data-k="${key}" data-d="-1" aria-label="פחות">${icon('minus', 18)}</button><output>${text}</output><button type="button" data-act="goal" data-k="${key}" data-d="1" aria-label="יותר">${icon('plus', 18)}</button></div></div>`;
let toastT;
function toast(t) { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => $('toast').classList.remove('on'), 3800); }

/** At most eight averaged steps, so a self-assessment shows its direction and not every small wobble. */
const calm = (v) => { const n = Math.min(8, v.length); return Array.from({ length: n }, (_, i) => { const p = v.slice(Math.floor(i * v.length / n), Math.floor((i + 1) * v.length / n)); return p.reduce((a, b) => a + b, 0) / p.length; }); };
const heat = (min) => (!min ? 0 : min < 45 ? 1 : min < 90 ? 2 : 3);
function dayCell(d, totals, cls = '') {
  const t = today(), min = totals.get(d) || 0, future = d > t, label = `${when(d)}${min ? `, ${dur(min)}` : ''}`;
  return `<button type="button" class="cell h${heat(min)}${d === t ? ' now' : ''}${future ? ' off' : ''} ${cls}" ${future ? 'disabled' : `data-act="log" data-d="${d}"`} aria-label="${label}"><span>${+d.slice(8)}</span>${min ? '<b></b>' : X.D.skip[d] ? '<em></em>' : ''}</button>`;
}

/* ------------------------------------------------------------------- today -- */
function classRow(d, c, o = X.slot(d, c)) {
  const attrs = `data-act="open" data-d="${d}" data-id="${c.id}"`;
  const btn = o.started ? '<span class="state">התחיל</span>' : o.status === 'booked' ? `<span class="state in">${icon('check', 16)} ${g('רשומה', 'רשום', 'בפנים')}</span>` : o.status === 'wait' ? '<span class="state">בהמתנה</span>'
    : `<button type="button" class="pill${o.full ? '' : ' solid'}" data-act="${o.full ? 'open' : 'quick'}" data-d="${d}" data-id="${c.id}">${o.full ? 'להמתנה' : 'הרשמה'}</button>`;
  return `<article class="class${o.started ? ' past' : ''}${o.status === 'booked' ? ' mine' : ''}"><button type="button" class="hit" ${attrs} aria-label="${esc(c.name)}, ${c.time}, פרטים"></button>
    <div class="t"><strong>${c.time}</strong><span>${dur(c.dur)}</span></div>
    <div class="i"><h3>${esc(c.name)}</h3><p>${esc(c.teacher)} · ${esc(c.level)}</p>${!o.started && !o.status ? `<p class="${o.full ? 'warn' : 'ok'}">${o.full ? 'מלא, אפשר להיכנס להמתנה' : o.left <= 3 ? `נשארו ${o.left === 1 ? 'מקום אחד' : `${o.left} מקומות`}` : ''}</p>` : ''}</div>${btn}</article>`;
}
function nextDays(n) {
  const out = [];
  for (let i = 0; i <= X.BOOK_DAYS && out.length < n; i++) { const d = addDays(today(), i); for (const c of X.classesOn(d)) if (out.length < n && X.startOf(d, c) > Date.now()) out.push([d, c]); }
  return out;
}
const VIEW = {};
VIEW.today = () => {
  const h = +new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit' }).format(new Date()), hi = h < 5 ? 'לילה טוב' : h < 12 ? 'בוקר טוב' : h < 17 ? 'צהריים טובים' : h < 21 ? 'ערב טוב' : 'לילה טוב';
  if (guest()) return `<h1>${hi}</h1><p class="lead">סטודיו קטן ליוגה בהשראת איינגר, בנווה צדק. תרגול מדויק, אביזרים ותשומת לב לכל אחת ואחד.</p>
    <button type="button" class="cta" data-act="tab" data-v="classes">מצאו שיעור</button>
    ${h2('השיעורים הקרובים', 'calendar')}<div class="list">${nextDays(3).map(([d, c]) => `<div><p class="daylabel">${when(d)}</p>${classRow(d, c)}</div>`).join('')}</div>
    ${firstTime()}${h2('מחירון', 'ticket')}${prices()}${contact()}`;
  const t = today(), list = X.entries(), totals = X.dayTotals(list), ws = X.weekStart(t), week = X.between(list, ws, t), { goals } = X.D;
  const cls = week.filter((e) => e.type === 'class').length, min = X.sum(week), nx = X.upcoming(), next = nx.find((b) => b.status === 'booked'), days = new Set(week.map((e) => e.date)).size;
  const paid = X.D.monthly >= t ? `<strong>מנוי פעיל</strong><span>עד ${fmtFull(X.D.monthly)}</span>` : X.D.credits > 0 && X.D.expire >= t ? `<strong>${X.D.credits === 1 ? 'כניסה אחת' : `${X.D.credits} כניסות`}</strong><span>בתוקף עד ${fmtFull(X.D.expire)}</span>` : '<strong>אין כניסות</strong><span>אפשר לרכוש כרטיסייה או מנוי</span>';
  return `<h1>${icon('leaf', 34)}<span>${hi}, ${esc(first())}</span></h1>
  <div class="cols"><div>
    ${next ? `<button type="button" class="next" data-act="open" data-d="${next.date}" data-id="${next.c.id}"><span class="k">השיעור הבא שלך</span><strong>${esc(next.c.name)}</strong><span>${when(next.date)} בשעה ${next.c.time} · ${esc(next.c.teacher)}</span>${icon('left', 22)}</button>`
    : `<button type="button" class="next" data-act="tab" data-v="classes"><span class="k">עוד אין שיעור ביומן</span><strong>${g('בואי נמצא לך שיעור', 'בוא נמצא לך שיעור', 'מצאו שיעור')}</strong><span>ההרשמה פתוחה לשבועיים הקרובים</span>${icon('left', 22)}</button>`}
    <button type="button" class="cta" data-act="log" data-d="${t}">מה תרגלתי היום</button>
    <p class="hint">שיעורים בסטודיו נכנסים ליומן לבד. כאן מוסיפים תרגול בבית.</p>
  </div><div>
    ${card(`<h3 class="big">${days ? `השבוע עד עכשיו: ${days === 1 ? 'יום אחד' : `${days} ימים`} ביומן.` : 'שבוע חדש, דף חלק.'}</h3>
      <div class="ringrow">${rings(goals.minutes ? min / goals.minutes : 0, goals.classes ? cls / goals.classes : 0, `זמן תרגול ${dur(min)}, ${classesN(cls)}`)}
        <dl><div><dt><i class="c1"></i>זמן תרגול<small>בחוץ</small></dt><dd>${min ? dur(min) : '0'}${goals.minutes ? `<small>מתוך ${dur(goals.minutes)}</small>` : ''}</dd></div>
        <div><dt><i class="c2"></i>שיעורים<small>בפנים</small></dt><dd>${cls}${goals.classes ? `<small>מתוך ${goals.classes}</small>` : ''}</dd></div></dl></div>
      ${link('goals', 'שינוי היעדים השבועיים')}
      <div class="week">${SHORT.map((s) => `<span class="wd">${s}</span>`).join('')}${SHORT.map((_, i) => dayCell(addDays(ws, i), totals)).join('')}</div>`)}
    ${card(`<div class="balance">${icon('ticket', 26)}<div>${paid}</div><button type="button" class="pill" data-act="tab" data-v="prices">${X.D.credits > 2 || X.D.monthly >= t ? 'למחירון' : 'לרכישה'}</button></div>`)}
    ${nx.length > 1 ? `${h2('בהמשך', 'calendar')}<div class="list">${nx.filter((b) => b !== next).map((b) => `<div><p class="daylabel">${when(b.date)}</p>${classRow(b.date, b.c)}</div>`).join('')}</div>` : ''}
  </div></div>`;
};

/* ----------------------------------------------------------------- classes -- */
VIEW.classes = () => {
  const t = today(), days = Array.from({ length: X.BOOK_DAYS + 1 }, (_, i) => addDays(t, i));
  if (!U.day || U.day < t) U.day = nextDays(1)[0]?.[0] || t;
  const mine = new Set(guest() ? [] : X.upcoming().filter((b) => b.status === 'booked').map((b) => b.date)), teachers = [...new Set(X.CLASSES.map((c) => c.teacher))];
  const list = X.classesOn(U.day).filter((c) => U.teacher === 'all' || c.teacher === U.teacher);
  return `<h1>שיעורים</h1>
    <div class="strip" id="strip">${days.map((d) => `<button type="button" data-act="day" data-v="${d}" aria-pressed="${d === U.day}" aria-label="${when(d)}"><span>${d === t ? 'היום' : SHORT[dow(d)]}</span><strong>${+d.slice(8)}</strong><b class="${mine.has(d) ? 'mine' : X.classesOn(d).length ? '' : 'none'}"></b></button>`).join('')}</div>
    <div class="chips" role="group" aria-label="מורה">${[['all', 'כל המורות'], ...teachers.map((x) => [x, x])].map(([v, l]) => `<button type="button" class="chip" data-act="teacher" data-v="${v}" aria-pressed="${v === U.teacher}">${l}</button>`).join('')}</div>
    <h2><span>${when(U.day)}</span></h2>
    <div class="list two">${list.map((c) => classRow(U.day, c)).join('') || card(`<p class="empty">${X.classesOn(U.day).length ? 'אין שיעור של המורה הזו ביום הזה.' : 'אין שיעורים ביום הזה.'}</p>`)}</div>
    <p class="hint">ביטול עד ${X.CANCEL_HOURS} שעות לפני השיעור מחזיר את הכניסה.</p>`;
};

/* ----------------------------------------------------------------- journal -- */
const locked = (title, text) => `<h1>${title}</h1>${card(`<div class="locked">${icon('leaf', 40)}<h3>${text}</h3><button type="button" class="cta" data-act="login">כניסה עם מספר נייד</button></div>`)}`;
VIEW.journal = () => {
  if (guest()) return locked('יומן', 'כאן יופיעו השיעורים והתרגול שלך, יום אחרי יום.');
  const t = today(), list = X.entries(), totals = X.dayTotals(list);
  let from, to, title, prev, next, cells;
  if (U.journal === 'month') {
    from = U.month + '-01'; const [y, m] = U.month.split('-').map(Number); to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    title = monthYear(U.month); prev = U.month > X.D.since.slice(0, 7); next = U.month < t.slice(0, 7);
    cells = '<span></span>'.repeat(dow(from)) + Array.from({ length: +to.slice(8) }, (_, i) => dayCell(addDays(from, i), totals)).join('');
  } else {
    from = U.week; to = addDays(from, 6); title = `${fmt(from)} – ${fmt(to)}`; prev = from > X.D.since; next = to < t;
    cells = Array.from({ length: 7 }, (_, i) => dayCell(addDays(from, i), totals)).join('');
  }
  const inside = X.between(list, from, to), days = [...new Set(inside.map((e) => e.date))].sort().reverse();
  return `<h1>יומן</h1>${seg('journal', U.journal, [['week', 'שבוע'], ['month', 'חודש']])}
    <div class="cols"><div><div class="pager"><button type="button" class="round" data-act="page" data-v="-1" aria-label="הקודם" ${prev ? '' : 'disabled'}>${icon('right')}</button><strong>${title}</strong><button type="button" class="round" data-act="page" data-v="1" aria-label="הבא" ${next ? '' : 'disabled'}>${icon('left')}</button></div>
    <div class="cal">${SHORT.map((s) => `<span class="wd">${s}</span>`).join('')}${cells}</div>
    <p class="legend"><span><b></b> יום עם תרגול</span><span>מעט <i class="h1"></i><i class="h2"></i><i class="h3"></i> הרבה</span><span><em></em> יום מנוחה</span></p></div>
    <div>${card(`<div class="figs"><div><strong>${n1(X.sum(inside) / 60)}</strong><span>שעות</span></div><div><strong>${days.length}</strong><span>ימים</span></div><div><strong>${inside.filter((e) => e.type === 'class').length}</strong><span>שיעורים בסטודיו</span></div></div>`)}
    ${days.length ? card(`<ul class="entries">${days.slice(0, U.journal === 'week' ? 7 : 5).map((d) => `<li><button type="button" data-act="log" data-d="${d}"><strong>${when(d)}</strong><span>${inside.filter((e) => e.date === d).map((e) => `${esc(e.name || X.TYPES[e.type].label)}, ${dur(e.min)}`).join(' · ')}</span></button></li>`).join('')}</ul>`) : card(`<p class="empty">עוד אין כאן תרגול. הקשה על יום פותחת אותו.</p>`)}</div></div>`;
};

/* ---------------------------------------------------------------- progress -- */
VIEW.progress = () => {
  if (guest()) return locked('התקדמות', 'כאן אפשר לראות איך התרגול נבנה עם הזמן.');
  const all = X.entries(), t = today(), from = X.periodFrom(U.period), list = X.between(all, from, t), total = X.sum(list), days = new Set(list.map((e) => e.date)).size, ser = X.series(all, U.period);
  const seg4 = seg('period', U.period, [['week', 'שבוע'], ['month', 'חודש'], ['q', '3 חודשים'], ['all', 'הכול']]);
  if (!all.length) return `<h1>התקדמות</h1>${card(`<div class="locked">${icon('chart', 40)}<h3>הגרפים יתמלאו אחרי השיעור הראשון.</h3><p>אפשר גם להתחיל מתרגול קצר בבית.</p><button type="button" class="cta" data-act="log" data-d="${t}">מה תרגלתי היום</button></div>`)}`;
  const span = Math.round((Date.parse(t) - Date.parse(from)) / 864e5) + 1, before = U.period === 'all' ? null : X.sum(X.between(all, addDays(from, -span), addDays(from, -1)));
  const diff = before ? Math.round(((total - before) / before) * 100) : null;
  const wd = Array.from({ length: 7 }, (_, i) => X.sum(list.filter((e) => dow(e.date) === i)) / Math.max(1, Array.from({ length: Math.min(span, 400) }, (_, k) => dow(addDays(from, k))).filter((x) => x === i).length) / 60);
  const best = wd.indexOf(Math.max(...wd)), nClass = all.filter((e) => e.type === 'class').length, mile = [10, 25, 50, 75, 100, 150, 200, 300, 500].find((x) => x > nClass), st = X.streak(all);
  const last4 = X.between(all, addDays(t, -27), t), home = X.sum(last4) ? Math.round((X.sum(last4.filter((e) => !['class', 'workshop'].includes(e.type))) / X.sum(last4)) * 100) : null;
  const favs = Object.entries(list.filter((e) => e.type === 'class').reduce((m, e) => ({ ...m, [e.name]: (m[e.name] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1])[0];
  const tips = [
    st > 1 && ['flame', `${st} שבועות ברצף עם תרגול.`], days > 2 && ['calendar', `היום שבו ${g('את מתרגלת', 'אתה מתרגל', 'יש')} הכי הרבה${g('', '', ' תרגול')}: ${DAYS[best]}.`],
    home !== null && ['person', `ב-4 השבועות האחרונים ${home}% מהזמן היה תרגול בבית, והשאר בסטודיו.`], favs && favs[1] > 2 && ['heart', `השיעור שחוזר הכי הרבה: ${esc(favs[0])}, ${favs[1]} פעמים.`],
    mile && ['leaf', `${classesN(nClass)} בסטודיו עד היום. עוד ${mile - nClass === 1 ? 'אחד' : mile - nClass} ומגיעים ל-${mile}.`],
  ].filter(Boolean);
  const types = Object.entries(X.TYPES).map(([k, v]) => ({ k, ...v, min: X.sum(list.filter((e) => e.type === k)), ser: X.series(all.filter((e) => e.type === k), U.period).map((x) => x.min) })).filter((x) => x.min).sort((a, b) => b.min - a.min);
  const max = Math.max(...ser.map((s) => s.min)), unit = U.period === 'week' ? 'יום' : U.period === 'all' ? 'חודש' : 'שבוע';
  const evals = Object.entries(X.D.evals).filter(([d]) => d >= from).sort(([a], [b]) => a.localeCompare(b)), areas = Object.entries(X.AREAS).map(([k, l]) => ({ k, l, v: evals.map(([, e]) => e[k]).filter(Boolean) })).filter((a) => a.v.length);
  return `<h1>התקדמות</h1>${seg4}
    ${card(`<div class="figs"><div><strong>${n1(total / 60)}</strong><span>שעות</span></div><div><strong>${days}</strong><span>ימים ביומן</span></div><div><strong>${list.filter((e) => e.type === 'class').length}</strong><span>שיעורים</span></div></div>${diff !== null ? `<p class="cmp">${diff === 0 ? 'בדיוק כמו בתקופה הקודמת.' : `${Math.abs(diff)}% ${diff > 0 ? 'יותר' : 'פחות'} זמן מהתקופה הקודמת.`}</p>` : ''}`)}
    <div class="cols"><section>${h2('מהיומן', 'notebook')}${card(tips.map(([i, x]) => `<p class="tip">${icon(i, 24)}<span>${x}</span></p>`).join('') || '<p class="empty">עוד קצת תרגול ויהיה כאן מה לספר.</p>')}</section>
    <section>${h2('לאורך התקופה', 'chart')}${card(`${area('over', ser.map((s) => ({ label: s.label, full: s.full, value: s.min, text: s.min ? dur(s.min) : 'בלי תרגול' })), max ? dur(max) : '')}<p class="read" data-read="over">זמן תרגול לכל ${unit}. הקשה על הקו מציגה את הנקודה.</p>
      ${U.table ? `<table><caption class="sr">זמן תרגול</caption><tbody>${ser.map((s) => `<tr><th scope="row">${s.full}</th><td>${s.min ? dur(s.min) : '–'}</td></tr>`).join('')}</tbody></table>` : ''}${link('table', U.table ? 'הסתרת הטבלה' : 'הצגה כטבלה')}`)}</section>
    <section>${h2('לפי סוג תרגול', null, `המספר: סך הכול בתקופה. הקו: לפי ${unit === 'חודש' ? 'חודשים' : unit === 'שבוע' ? 'שבועות' : 'ימים'}.`)}<div class="types">${types.map((x) => card(`<h3>${icon(x.icon, 26)}<span>${x.label}</span></h3><strong>${dur(x.min)}</strong>${spark(x.ser)}`)).join('')}</div></section>
    <section>${h2('לפי ימי השבוע', 'calendar')}${card(`${bars(wd.map((v, i) => ({ label: SHORT[i], value: v, text: v ? n1(v) : '0' })))}<p class="read">ממוצע בשעות לכל יום בשבוע, כולל ימים בלי תרגול.</p>`)}</section>
    <section>${h2('איך זה מרגיש', null, 'ההערכה העצמית שלך. השורה מראה את האחרונה, והקו את הדרך אליה.')}${card(areas.map((a) => `<div class="feel"><span>${a.l}</span>${a.v.length > 1 ? spark(calm(a.v), 5) : ''}<b>${X.SCORES[a.v.at(-1) - 1]}</b></div>`).join('') || `<p class="empty">עוד אין הערכות בתקופה הזו. אפשר להוסיף אחת מתוך ״מה תרגלתי היום״.</p>`)}</section></div>
    <p class="hint">עד היום ביומן: ${n1(X.sum(all) / 60)} שעות של תרגול.</p>`;
};

/* ---------------------------------------------------------------------- me -- */
const contact = () => card(`<nav class="more" aria-label="הסטודיו"><a href="tel:+972502405854">${icon('phone')}<span>טלפון ווואטסאפ: <bdi dir="ltr">050-2405854</bdi></span></a><a href="https://lili8yoga.com/terms" target="_blank" rel="noopener">${icon('book')}<span>תקנון, פרטיות וביטול עסקה</span></a></nav><p class="hint">לילינבלום 8, תל אביב. הכניסה בצד ימין, ללובי של הבניין.</p>`);
const firstTime = () => `${h2('פעם ראשונה ביוגה?', 'leaf')}${card('<p class="tip"><span>לא צריך להיות גמישים ולא צריך להביא כלום. מזרנים, ציוד ומי שתייה מחכים כאן.</span></p><p class="tip"><span>בגדים נוחים, ומתרגלים יחפים. כדאי להגיע 10 דקות לפני.</span></p>')}`;
const prices = () => `<div class="types prices">${X.PRODUCTS.map((p) => card(`<h3><span>${p.name}</span></h3><strong>${money(p.price)}</strong><p>${p.monthly ? 'ללא הגבלה, 30 יום' : `${p.credits === 1 ? 'כניסה אחת' : `${p.credits} כניסות`}, בתוקף ${p.days} יום`}${p.credits > 1 ? `<br>${money(p.price / p.credits)} לשיעור` : ''}</p><button type="button" class="pill${p.best ? ' solid' : ''}" data-act="buy" data-id="${p.id}">רכישה</button>`)).join('')}</div>`;
VIEW.prices = () => `<h1><button type="button" class="round" data-act="tab" data-v="${guest() ? 'today' : 'me'}" aria-label="חזרה">${icon('right')}</button><span>מחירון</span></h1>${prices()}<p class="hint">תשלום מאובטח באשראי, ביט, Apple Pay ו-Google Pay. אפשר לבטל תוך 14 ימים, לפי התקנון.</p>`;
const times = (key) => `<select data-pref="${key}">${Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`).map((x) => `<option${x === X.D.prefs[key] ? ' selected' : ''}>${x}</option>`).join('')}</select>`;
const goalsCard = () => card(`<p class="sub">היעד ממלא את הטבעות במסך ״היום״. אפשר גם בלי.</p>${step('classes', 'שיעורים בסטודיו', X.D.goals.classes || 'ללא')}${step('minutes', 'זמן תרגול', X.D.goals.minutes ? dur(X.D.goals.minutes) : 'ללא')}`);
VIEW.me = () => {
  if (guest()) return `${locked('אני', 'הכניסות, הרכישות וההעדפות שלך במקום אחד.')}${contact()}`;
  const p = X.D.prefs, chips = (key, opts) => `<div class="chips">${opts.map(([v, l]) => `<button type="button" class="chip" data-act="pref" data-k="${key}" data-v="${v}" aria-pressed="${v === p[key]}">${l}</button>`).join('')}</div>`;
  return `<h1>${icon('leaf', 34)}<span>${esc(X.D.name)}</span></h1><div class="cols">
    <section>${h2('יעדים שבועיים')}${goalsCard()}</section>
    <section>${h2('הכרטיסייה והרכישות')}${card(`<div class="balance">${icon('ticket', 26)}<div>${X.D.monthly >= today() ? `<strong>מנוי פעיל</strong><span>עד ${fmtFull(X.D.monthly)}</span>` : `<strong>${X.D.credits} כניסות</strong><span>בתוקף עד ${fmtFull(X.D.expire)}</span>`}</div><button type="button" class="pill" data-act="tab" data-v="prices">למחירון</button></div>${X.D.orders.length ? `<ul class="orders">${X.D.orders.slice(0, 4).map((o) => `<li><span>${o.name}</span><span>${fmtFull(o.date)}</span><span>${money(o.price)}</span></li>`).join('')}</ul>` : ''}`)}</section>
    <section>${h2('פנייה')}${card(`<p class="sub">באיזו לשון לפנות אליך, באתר ובוואטסאפ.</p>${seg('lang', p.lang, [['f', 'בלשון נקבה'], ['m', 'בלשון זכר'], ['n', 'לא משנה לי']])}<p class="sample">${g('כך זה ייראה: ״את רשומה לשיעור, נתראה מחר״', 'כך זה ייראה: ״אתה רשום לשיעור, נתראה מחר״', 'כך זה ייראה: ״ההרשמה לשיעור נקלטה, נתראה מחר״')}</p>`)}</section>
    <section>${h2('תצוגה')}${card(`<p class="sub">גודל הטקסט</p>${seg('size', p.size, [['m', 'רגיל'], ['l', 'גדול'], ['xl', 'גדול מאוד']])}`)}</section>
    <section>${h2('הודעות בוואטסאפ')}${card(`<p class="sub">תזכורת לשיעור</p>${chips('reminder', [['evening', 'בערב שלפני'], ['morning', 'באותו יום'], ['none', 'בלי תזכורת']])}<hr>${sw('seat', 'התפנה מקום בשיעור שחיכיתי לו')}${sw('lowCard', 'הכרטיסייה עומדת להיגמר')}${sw('weekly', 'סיכום שבועי', 'במוצאי שבת')}${sw('monthly', 'סיכום חודשי', 'ב-1 בחודש')}<hr>
      <p class="sub">שעות שקט</p><div class="quiet"><label>מ-${times('from')}</label><label>עד${times('to')}</label></div>${sw('shabbat', 'הודעות גם בשבת')}<p class="note">ביטול או שינוי שעה של שיעור יישלחו תמיד, כדי ${g('שלא תגיעי', 'שלא תגיע', 'שלא תהיה הגעה')} לחינם.</p>`)}</section>
    <section>${h2('הערכה עצמית')}${card(`<p class="sub">כמה פעמים לשאול איך זה מרגיש</p>${chips('evalFreq', [['class', 'אחרי כל שיעור'], ['week', 'פעם בשבוע'], ['month', 'פעם בחודש'], ['off', 'לא לשאול']])}`)}</section>
    <section>${h2('מי רואה את היומן')}${card(`<p>היומן וההערכות הם שלך בלבד. אין השוואה לאחרות ואין ציונים.</p>${sw('share', 'לשתף את היומן עם שירה', 'לקריאה בלבד. אפשר להפסיק בכל רגע.')}`)}</section>
    <section>${h2('הסטודיו')}${contact()}<div class="btns"><button type="button" class="pill" data-act="logout">יציאה</button></div></section></div>`;
};

/* ------------------------------------------------------------------ sheets -- */
const SHEET = {};
SHEET.open = ({ d, id }) => {
  const c = X.byId(id), o = guest() ? { ...X.slot(d, c), status: null } : X.slot(d, c), how = X.entitled(d);
  const note = o.started ? 'השיעור כבר התחיל.' : o.status === 'booked' ? `ביטול עד ${X.CANCEL_HOURS} שעות לפני השיעור מחזיר את הכניסה.` : o.status === 'wait' ? 'אם יתפנה מקום, ההרשמה תתבצע לבד ותישלח הודעה.' : o.full ? 'השיעור מלא. אפשר להיכנס לרשימת ההמתנה.'
    : guest() ? 'להרשמה נכנסים עם מספר נייד. בפעם הראשונה מחכה שיעור ניסיון.' : how === 'monthly' ? 'השיעור כלול במנוי שלך.' : how ? 'תרד כניסה אחת מהכרטיסייה.' : 'אין כניסות בתוקף לתאריך הזה.';
  const act = o.started ? '' : o.status ? `<button type="button" class="cta quiet" data-act="cancel" data-d="${d}" data-id="${id}">${o.status === 'wait' ? 'יציאה מרשימת ההמתנה' : 'ביטול ההרשמה'}</button>`
    : `<button type="button" class="cta" data-act="book" data-d="${d}" data-id="${id}">${guest() ? 'כניסה והרשמה' : !how ? 'לבחירת כרטיסייה' : o.full ? 'לרשימת ההמתנה' : 'הרשמה לשיעור'}</button>`;
  return [esc(c.name), `<p class="lead">${when(d)}, ${rng(c.time, endT(c.time, c.dur))}</p>${card(`<p class="tip">${icon('user', 24)}<span>${esc(c.teacher)}</span></p><p class="tip">${icon('leaf', 24)}<span>${esc(c.level)}</span></p><p class="tip">${icon('users', 24)}<span>${o.full ? 'השיעור מלא' : `${o.left === 1 ? 'נשאר מקום אחד' : `${o.left} מקומות פנויים`}`}</span></p>`)}<p>${esc(c.desc)}</p><p class="note">${note}</p>`, act];
};
const MINS = [0, 10, 15, 20, 30, 45, 60, 90, 120];
SHEET.log = ({ d }) => {
  const classes = X.entries().filter((e) => e.date === d && e.auto), ev = X.D.evals[d] || {}, areas = Object.entries(X.AREAS), show = U.moreEval || Object.keys(ev).length > 1 ? areas : areas.slice(0, 1);
  return [when(d), `<div class="pager"><button type="button" class="round" data-act="logday" data-v="-1" aria-label="יום קודם" ${d > addDays(today(), -365) ? '' : 'disabled'}>${icon('right')}</button><strong>${long(d)}</strong><button type="button" class="round" data-act="logday" data-v="1" aria-label="יום הבא" ${d < today() ? '' : 'disabled'}>${icon('left')}</button></div>
    ${classes.length ? `${h2('בסטודיו', null, 'נכנס לבד מההרשמה לשיעור.')}${card(classes.map((e) => `<p class="tip">${icon('check', 24)}<span>${esc(e.name)} עם ${esc(e.teacher)}<small>${e.time} · ${dur(e.min)}</small></span></p>`).join(''))}` : ''}
    ${h2('תרגול ולימוד', null, 'כמה זמן בערך')}
    <div class="practice">${Object.entries(X.TYPES).filter(([k]) => k !== 'class').map(([k, t]) => { const m = X.getLog(d, k); return `<div class="p${m ? ' on' : ''}">${icon(t.icon, 26)}<span>${t.label}<small>${t.sub}</small></span><div><button type="button" data-act="min" data-k="${k}" data-d="-1" aria-label="${t.label}: פחות" ${m ? '' : 'disabled'}>${icon('minus', 18)}</button><output>${m ? dur(m) : '–'}</output><button type="button" data-act="min" data-k="${k}" data-d="1" aria-label="${t.label}: יותר">${icon('plus', 18)}</button></div></div>`; }).join('')}</div>
    <p class="links">${link('yesterday', 'כמו ביום הקודם')} · ${link('skip', X.D.skip[d] ? 'ביטול יום מנוחה' : 'היה יום מנוחה')}</p>
    ${X.D.prefs.evalFreq === 'off' ? '' : `${h2('איך זה מרגיש', null, 'לא כמה זמן, אלא התחושה שלך. אפשר לדלג.')}${card(`${show.map(([k, l]) => `<div class="eval"><h3>${l}</h3><div role="group" aria-label="${l}">${X.SCORES.map((s, i) => `<button type="button" data-act="score" data-k="${k}" data-v="${i + 1}" aria-pressed="${ev[k] === i + 1}"><i>${'●'.repeat(i + 1)}<u>${'●'.repeat(4 - i)}</u></i>${s}</button>`).join('')}</div></div>`).join('')}${show.length < areas.length ? link('moreeval', `עוד ${areas.length - 1} תחומים`) : ''}`)}`}`,
  '<button type="button" class="cta" data-act="done">סיום</button>'];
};
SHEET.goals = () => ['יעדים שבועיים', goalsCard(), '<button type="button" class="cta" data-act="close">סיום</button>'];
SHEET.buy = ({ id }) => { const p = X.PRODUCTS.find((x) => x.id === id); return [p.name, `${card(`<div class="figs"><div><strong>${money(p.price)}</strong><span>${p.monthly ? 'ללא הגבלה, 30 יום' : `${p.credits === 1 ? 'כניסה אחת' : `${p.credits} כניסות`}, ${p.days} יום`}</span></div></div>`)}<label class="agree"><input type="checkbox" id="agree"><span>אני מעל גיל 18 ומאשר/ת את <a href="https://lili8yoga.com/terms" target="_blank" rel="noopener">התקנון</a>, כולל תנאי הביטול</span></label><p class="note" id="agreeMsg">בהדגמה אין תשלום אמיתי. הכניסות יתווספו מיד.</p>`, `<button type="button" class="cta" data-act="pay" data-id="${id}">לתשלום ${money(p.price)}</button>`]; };
SHEET.demo = () => ['אפשרויות ההדגמה', `<p class="lead">הכול כאן מומצא ונשמר רק בדפדפן הזה. אין הרשמות, תשלומים או הודעות אמיתיות.</p>
  ${h2('צבעים')}${seg('palette', X.D.palette, [['green', 'ירוק של הסטודיו'], ['indigo', 'כחול ולילך']])}
  ${h2('מי נכנסה')}<div class="chips">${[['regular', 'מתרגלת כבר 8 חודשים'], ['new', 'נרשמה עכשיו'], ['guest', 'אורחת, בלי כניסה']].map(([v, l]) => `<button type="button" class="chip" data-act="who" data-v="${v}" aria-pressed="${X.D.who === v}">${l}</button>`).join('')}</div>`, '<button type="button" class="cta" data-act="close">סיום</button>'];

function renderSheet(reset) {
  const el = $('sheet');
  if (!U.sheet) { if (el.open) el.close(); return; }
  const [title, body, foot] = SHEET[U.sheet.k](U.sheet), top = reset ? 0 : el.querySelector('.sb')?.scrollTop || 0, focus = !reset && el.contains(document.activeElement) ? keyOf(document.activeElement) : null;
  el.innerHTML = `<div class="sh"><h2 id="sheetTitle">${title}</h2><button type="button" class="round" data-act="close" aria-label="סגירה">${icon('x')}</button></div><div class="sb">${body}</div>${foot ? `<div class="sf">${foot}</div>` : ''}`;
  if (!el.open) el.showModal();
  el.querySelector('.sb').scrollTop = top;
  if (focus) [...el.querySelectorAll('[data-act]')].find((b) => keyOf(b) === focus)?.focus({ preventScroll: true });
}
const keyOf = (b) => JSON.stringify(b.dataset);
const sheet = (k, data = {}) => { U.sheet = { k, ...data }; renderSheet(true); };
const close = () => { U.sheet = null; U.moreEval = false; renderSheet(); };
$('sheet').addEventListener('close', () => { U.sheet = null; U.moreEval = false; render(); });
$('sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) close(); });

/* ------------------------------------------------------------------ render -- */
const TABS = [['today', 'היום', 'sun'], ['classes', 'שיעורים', 'calendar'], ['journal', 'יומן', 'notebook'], ['progress', 'התקדמות', 'chart'], ['me', 'אני', 'user']];
function render(top) {
  document.documentElement.dataset.palette = X.D.palette; document.documentElement.dataset.size = X.D.prefs.size;
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  const strip = $('strip')?.scrollLeft, act = document.activeElement, focus = !top && $('view').contains(act) && act.dataset?.act ? keyOf(act) : null;
  $('tabs').innerHTML = TABS.map(([k, l, i]) => `<a href="#${k}"${k === U.tab || (k === 'me' && U.tab === 'prices') ? ' aria-current="page"' : ''}>${icon(i, 25)}<span>${l}</span></a>`).join('');
  $('view').innerHTML = VIEW[U.tab](); $('view').dataset.tab = U.tab;
  bindPlots($('view'));
  if ($('strip') && strip) $('strip').scrollLeft = strip;
  if (focus) [...$('view').querySelectorAll('[data-act]')].find((b) => keyOf(b) === focus)?.focus({ preventScroll: true });
  if (top) scrollTo({ top: 0, behavior: 'instant' });
}
function route() { const t = location.hash.slice(1); U.tab = VIEW[t] ? t : 'today'; if (U.sheet) close(); render(true); }
addEventListener('hashchange', route);

/* ----------------------------------------------------------------- actions -- */
function doBook(d, id) {
  const c = X.byId(id);
  if (guest()) { U.pending = { d, id }; return login(); }
  if (!X.entitled(d)) { close(); location.hash = 'prices'; toast('כדי להירשם צריך כניסה בתוקף. אפשר לבחור כאן.'); return; }
  const r = X.book(d, c); close(); render();
  toast(r === 'wait' ? `${g('נכנסת', 'נכנסת', 'ההרשמה')} לרשימת ההמתנה ל${c.name}${g('', '', ' נקלטה')}.` : `${g('נרשמת', 'נרשמת', 'ההרשמה נקלטה')}: ${c.name}, ${when(d)} ב-${c.time}.`);
}
function login() { const p = U.pending; X.restart('new'); U.pending = null; close(); render(); if (p) sheet('open', p); else toast('בהדגמה נכנסים בלי קוד. ברוכים הבאים!'); }
const ACT = {
  tab: (b) => { location.hash = b.v; }, demo: () => sheet('demo'), close, goals: () => sheet('goals'), login,
  day: (b) => { U.day = b.v; render(); }, teacher: (b) => { U.teacher = b.v; render(); },
  journal: (b) => { U.journal = b.v; render(); }, period: (b) => { U.period = b.v; render(); }, table: () => { U.table = !U.table; render(); },
  page: (b) => { if (U.journal === 'week') U.week = addDays(U.week, 7 * b.v); else { const [y, m] = U.month.split('-').map(Number); U.month = new Date(Date.UTC(y, m - 1 + +b.v, 15)).toISOString().slice(0, 7); } render(); },
  open: (b) => sheet('open', { d: b.d, id: b.id }), quick: (b) => doBook(b.d, b.id), book: (b) => doBook(b.d, b.id),
  cancel: (b) => { const r = X.cancel(b.d, X.byId(b.id)); close(); render(); toast(r.wait ? 'היציאה מרשימת ההמתנה נקלטה.' : r.back ? 'ההרשמה בוטלה והכניסה חזרה לכרטיסייה.' : 'ההרשמה בוטלה.'); },
  log: (b) => { if (guest()) return login(); sheet('log', { d: b.d }); }, logday: (b) => sheet('log', { d: addDays(U.sheet.d, +b.v) }),
  min: (b) => { const m = X.getLog(U.sheet.d, b.k); const next = +b.d > 0 ? (MINS.find((x) => x > m) ?? m + 30) : (m > 120 ? m - 30 : MINS.filter((x) => x < m).at(-1) ?? 0); X.setLog(U.sheet.d, b.k, next); renderSheet(); },
  yesterday: () => { const y = addDays(U.sheet.d, -1), l = X.D.log.filter((e) => e.date === y); if (!l.length) return toast('ביום הקודם לא נרשם תרגול בבית.'); l.forEach((e) => X.setLog(U.sheet.d, e.type, e.min)); renderSheet(); },
  skip: () => { const { d } = U.sheet; if (X.D.skip[d]) delete X.D.skip[d]; else { X.D.skip[d] = true; X.D.log = X.D.log.filter((e) => e.date !== d); } X.save(); renderSheet(); },
  score: (b) => { const e = (X.D.evals[U.sheet.d] ||= {}); if (e[b.k] === +b.v) delete e[b.k]; else e[b.k] = +b.v; if (!Object.keys(e).length) delete X.D.evals[U.sheet.d]; X.save(); renderSheet(); },
  moreeval: () => { U.moreEval = true; renderSheet(); }, done: () => { close(); toast('נשמר ביומן.'); },
  goal: (b) => { const G = X.D.goals, by = b.k === 'classes' ? 1 : 30; G[b.k] = Math.max(0, Math.min(b.k === 'classes' ? 7 : 1200, G[b.k] + by * b.d)); X.save(); if (U.sheet) renderSheet(); else render(); },
  pref: (b) => { X.D.prefs[b.k] = b.v; X.save(); render(); }, lang: (b) => ACT.pref({ k: 'lang', v: b.v }), size: (b) => ACT.pref({ k: 'size', v: b.v }),
  buy: (b) => { if (guest()) return login(); sheet('buy', { id: b.id }); },
  pay: (b) => { if (!$('agree').checked) { $('agreeMsg').textContent = 'צריך לאשר את התקנון כדי להמשיך.'; $('agreeMsg').classList.add('warn'); $('agree').focus(); return; } const p = X.PRODUCTS.find((x) => x.id === b.id); X.buy(p); close(); location.hash = 'today'; render(true); toast(`${p.name} נוספה לחשבון. תודה!`.replace('מנוי חודשי נוספה', 'המנוי נוסף').replace('שיעור בודד נוספה', 'השיעור נוסף')); },
  palette: (b) => { X.D.palette = b.v; X.save(); render(); renderSheet(); }, who: (b) => { X.restart(b.v); U.month = today().slice(0, 7); U.week = X.weekStart(today()); render(); renderSheet(); },
  logout: () => { X.restart('guest'); location.hash = 'today'; render(true); },
};
document.addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) ACT[b.dataset.act]({ ...b.dataset }); });
document.addEventListener('change', (e) => { const k = e.target.dataset?.pref; if (!k) return; X.D.prefs[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; X.save(); });

$('mark').innerHTML = icon('leaf', 22);
route();
