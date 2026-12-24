// Whether the site speaks to her or to him. Follows members.gender once the member is loaded; remembered on this device, so
// the sign-in form is right too. Before anyone signed in here: feminine.
let male = false;
try { male = localStorage.gender === 'm'; } catch { /* storage blocked */ }
export const gender = () => (male ? 'm' : 'f');
export function setGender(v) {
  if (v !== 'f' && v !== 'm') return;
  male = v === 'm';
  try { localStorage.gender = v; } catch { /* storage blocked */ }
}
/** The wording for the current form of address. Call it when showing the text, not when the file loads. */
export const g = (f, m) => (male ? m : f);
