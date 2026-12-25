// The texts of the customer site that the studio edits in the admin settings (settings/texts, only what was changed; missing or empty = the
// text here). Both sites use this file. A blank line starts a new paragraph. Words in braces are filled in, so a changed setting never leaves
// a wrong number in the text.
export const DEFAULT_TEXTS = {
  studioTitle: 'קצת מרחב פשוט להיות.',
  studioBody: 'ברוכים הבאים ל{שם}. מזרימות ממריצות ועד תרגולים איטיים ומרגיעים, בקבוצות קטנות.\n\n{כתובת}. ההרשמה לשיעורים כאן באתר.',
  firstTitle: 'הפעם הראשונה שלך על המזרן',
  firstBody: 'יוגה היא תרגול, לא הופעה. התחילו בשיעור האטה שמתאים למתחילים, נועו בקצב שלכם וספרו למורה שזו הפעם הראשונה שלכם.\n\nבחרו בגדים נוחים, הביאו מים והגיעו קצת לפני הזמן כדי להתמקם. אין צורך להכיר את התנוחות מראש.',
  arriveTitle: 'לפני שמגיעים',
  arriveClock: 'כדאי להגיע כמה דקות לפני\nהשיעור כדי להתמקם בנחת.',
  arriveShirt: 'לבשו משהו נוח\nוהביאו בקבוק מים.',
  policy: policyText(),
};
/** Until it is edited, the cancellation text speaks to her or him, and promises a WhatsApp message only when there is one. */
export function policyText(g = (f) => f, whatsapp = true) {
  return `ביטול עד {שעות} שעות לפני תחילת השיעור מחזיר את הכניסה לכרטיסייה. ביטול מאוחר יותר נחשב ככניסה. כשמתפנה מקום, ${g('הראשונה ברשימת ההמתנה נרשמת', 'הראשון ברשימת ההמתנה נרשם')} אוטומטית${whatsapp ? ` ${g('ומקבלת', 'ומקבל')} הודעת וואטסאפ` : ', וכדאי לבדוק באזור האישי'}. ${g('מי שנכנסה', 'מי שנכנס')} מרשימת ההמתנה פחות מ-{שעות} שעות לפני השיעור ${g('יכולה', 'יכול')} לבטל בלי לאבד כניסה.`;
}
export const fillText = (text, st) => text.replaceAll('{שעות}', st.cancelHours).replaceAll('{שם}', st.name || 'לילינבלום 8 יוגה').replaceAll('{כתובת}', st.address || 'לילינבלום 8, תל אביב');
/** What to keep for a field: nothing when it is empty or as in the original, so it follows the original again. */
export const textToSave = (key, value) => { const v = value.replace(/\r/g, '').trim(); return v === DEFAULT_TEXTS[key] ? '' : v; };
