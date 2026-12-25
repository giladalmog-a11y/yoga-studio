// Class styles, for both sites. The list is settings/studio.styles (labels, edited in the admin settings). A class keeps its style as the
// label itself; classes from before the list hold one of the four keys below. No style chosen = found in the class's name.
const KNOWN = {
  vinyasa: { label: 'ויניאסה', level: 'לכל הרמות', desc: 'תרגול זורם שמחבר בין נשימה לתנועה. חימום עדין, רצפים מחושבים ורגע של שקט.', re: /ויניאסה|וינאסה|vinyasa|אשטנגה|זרימ/i },
  hatha: { label: 'האטה', level: 'מתאים למתחילים', desc: 'תרגול איטי ומדויק, עם זמן להתמקם בכל תנוחה ולהקשיב לגוף.', re: /האטה|hatha/i },
  yin: { label: 'יין', level: 'לכל הרמות', desc: 'תנוחות ממושכות ושקטות על המזרן, לשחרור עמוק ולאיפוס בסוף היום.', re: /יין|yin/i },
  restorative: { label: 'משקם', level: 'לכל הרמות', desc: 'תרגול מרגיע עם אביזרים ותמיכה מלאה, כדי לנוח באמת.', re: /משקם|רסטור|restor/i },
};
const OTHER = { color: 'other', label: 'יוגה', level: 'לכל הרמות', desc: 'שיעור יוגה בקבוצה קטנה, בקצב שמתאים לך.' };
export const DEFAULT_STYLES = Object.values(KNOWN).map((k) => k.label);
const COLORS = ['a', 'b', 'c', 'd']; // for styles the studio added, by their place in the list

/** 'ויניאסה, איינגאר' from the settings field → the list, without empty or repeated ones. */
export const parseStyles = (text) => [...new Set(text.split(',').map((x) => x.trim().slice(0, 30)).filter(Boolean))];
/** What the class form shows as chosen: '' (by name), 'other', or a label. */
export const chosenStyle = (c) => KNOWN[c.style]?.label ?? c.style ?? '';

/** {label, color, level, desc} of a class. `color` is the end of its css class. */
export function styleFor(c, list = DEFAULT_STYLES) {
  const name = c.name || '';
  let label = chosenStyle(c);
  if (!label) {
    label = [...list].sort((a, b) => b.length - a.length).find((l) => name.includes(l))
      ?? Object.values(KNOWN).find((k) => list.includes(k.label) && k.re.test(name))?.label ?? 'other';
  }
  if (label === 'other') return OTHER;
  const key = Object.keys(KNOWN).find((k) => KNOWN[k].label === label);
  if (key) return { ...KNOWN[key], color: key };
  const at = list.filter((l) => !DEFAULT_STYLES.includes(l)).indexOf(label);
  return { ...OTHER, label, color: at < 0 ? 'other' : COLORS[at % COLORS.length] };
}
