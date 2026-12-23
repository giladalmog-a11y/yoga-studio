// Seeds the timetable, price list, settings and the first admin.
//   Local:      node scripts/seed.mjs --emulator --admin 0501234567
//   Production: GOOGLE_CLOUD_PROJECT=<id> node scripts/seed.mjs --admin 05XXXXXXXX
//               (needs `gcloud auth application-default login`)
// Only writes documents that do not exist yet, so it is safe to re-run.
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

if (flag('--emulator')) {
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
  process.env.GOOGLE_CLOUD_PROJECT ||= 'demo-yoga';
}
const projectId = process.env.GOOGLE_CLOUD_PROJECT;
if (!projectId) { console.error('Set GOOGLE_CLOUD_PROJECT or pass --emulator'); process.exit(1); }
initializeApp({ projectId });
const db = getFirestore();

function e164(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('972')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^5\d{8}$/.test(d) ? '+972' + d : null;
}

// Sample timetable and prices: replace with the studio's real ones in the admin screen.
const classes = [
  [0, '07:00', 60, 'ויניאסה בוקר', 'נועה', 14, 'אולם גדול'], [0, '18:30', 75, 'האטה יוגה', 'מיכל', 16, 'אולם גדול'], [0, '20:00', 60, 'יין יוגה', 'דנה', 12, 'אולם קטן'],
  [1, '09:30', 75, 'יוגה בהריון', 'יעל', 10, 'אולם קטן'], [1, '19:00', 75, 'אשטנגה', 'נועה', 14, 'אולם גדול'],
  [2, '07:00', 60, 'ויניאסה בוקר', 'נועה', 14, 'אולם גדול'], [2, '12:00', 45, 'מדיטציה ונשימה', 'דנה', 12, 'אולם קטן'], [2, '18:30', 75, 'יוגה למתחילות', 'מיכל', 12, 'אולם גדול'],
  [3, '09:30', 75, 'האטה יוגה', 'מיכל', 16, 'אולם גדול'], [3, '19:00', 75, 'ויניאסה פלואו', 'יעל', 14, 'אולם גדול'],
  [4, '07:00', 60, 'ויניאסה בוקר', 'נועה', 14, 'אולם גדול'], [4, '18:30', 75, 'יוגה למתחילות', 'מיכל', 12, 'אולם גדול'], [4, '20:00', 60, 'יין יוגה', 'דנה', 12, 'אולם קטן'],
  [5, '08:30', 90, 'פרקטיקה פתוחה', 'יעל', 18, 'אולם גדול'], [5, '10:30', 60, 'יוגה בהריון', 'יעל', 10, 'אולם קטן'],
];
const products = {
  single: { name: 'שיעור בודד', price: 70, credits: 1, validDays: 30, type: 'card', active: true, order: 1 },
  card5: { name: 'כרטיסיית 5', price: 320, credits: 5, validDays: 60, type: 'card', active: true, order: 2 },
  card10: { name: 'כרטיסיית 10', price: 590, credits: 10, validDays: 120, type: 'card', active: true, order: 3 },
  monthly: { name: 'מנוי חודשי ללא הגבלה', price: 420, credits: 0, validDays: 30, type: 'monthly', active: true, order: 4 },
};

async function createIfMissing(path, data) {
  const ref = db.doc(path);
  if ((await ref.get()).exists) return false;
  await ref.set(data);
  return true;
}

let n = 0;
const existingClasses = await db.collection('classes').limit(1).get();
if (existingClasses.empty) {
  for (const [i, c] of classes.entries()) {
    await db.doc(`classes/c${String(i + 1).padStart(2, '0')}`).set({ day: c[0], time: c[1], dur: c[2], name: c[3], teacher: c[4], cap: c[5], room: c[6], active: true });
    n++;
  }
}
for (const [id, p] of Object.entries(products)) if (await createIfMissing(`products/${id}`, p)) n++;
if (await createIfMissing('settings/studio', { name: 'לילינבלום 8 יוגה', cancelHours: 4, bookDays: 14, trialCredits: 1, onlinePayments: flag('--emulator'), teachers: ['נועה', 'מיכל', 'דנה', 'יעל'], rooms: ['אולם גדול', 'אולם קטן'] })) n++;

const admin = val('--admin');
if (admin) {
  const p = e164(admin);
  if (!p) { console.error('Invalid admin phone', admin); process.exit(1); }
  if (await createIfMissing(`admins/${p}`, { addedAt: Date.now(), owner: true })) n++;
  console.log('Admin phone:', p);
}
console.log(`Seeded ${n} documents in ${projectId}${flag('--emulator') ? ' (emulator)' : ''}.`);
process.exit(0);
