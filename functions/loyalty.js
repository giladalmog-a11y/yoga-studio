// A free class after every N classes: a class paid with an entry is one punch, counted once it is over (as the policy says, not showing
// up counts too). members.punches = punches towards the next free class; N = settings/studio.loyaltyEvery.
import * as T from './time.js';
import { message, dayOf } from './messages.js';

const FREE_DAYS = 30; // a free class is good for at least this long
/** N, always 3 to 99. */
export const loyaltyEvery = (st) => Math.min(99, Math.max(3, Math.round(+st?.loyaltyEvery) || 10));

/** The member's fields after one more punch. */
export function punch(m, every, now) {
  const p = (m.punches || 0) + 1, free = Math.floor(p / every), today = T.studioToday(now);
  if (free < 1) return { punches: p };
  const expired = (m.credits || 0) > 0 && !!m.creditsExpire && m.creditsExpire < today, credits = expired ? 0 : m.credits || 0, until = T.addDays(today, FREE_DAYS);
  return {
    punches: p - free * every, freeAt: now, credits: credits + free,
    creditsExpire: credits > 0 && !m.creditsExpire ? null : m.creditsExpire > until ? m.creditsExpire : until,
  };
}

/** Punches everyone registered for the classes that ended. Runs every 15 minutes; safe to repeat: `punched` on the booking, and
 *  `counted` on the session until someone is added to it afterwards. Returns how many were punched. */
export async function countPunches(db, now = Date.now()) {
  const today = T.studioToday(now), every = loyaltyEvery((await db.doc('settings/studio').get()).data());
  const sessions = (await db.collection('sessions').where('date', '>=', T.addDays(today, -2)).where('date', '<=', today).get()).docs
    .filter((d) => { const s = d.data(); return !s.cancelled && !s.counted && s.count > 0 && s.startAt + (s.dur || 60) * 60e3 <= now; });
  let n = 0;
  for (const ses of sessions) {
    const list = (await db.collection('bookings').where('sessionId', '==', ses.id).where('status', '==', 'booked').get()).docs;
    for (const { ref } of list.filter((d) => d.data().paidWith === 'credit' && !d.data().punched)) {
      n += await db.runTransaction(async (tx) => {
        const b = (await tx.get(ref)).data(), memRef = db.doc(`members/${b.uid}`), mem = await tx.get(memRef);
        if (b.status !== 'booked' || b.punched || !mem.exists) return 0;
        tx.update(ref, { punched: true });
        const m = mem.data(), upd = punch(m, every, now);
        tx.update(memRef, upd);
        // She hears of the free class soon after the class that earned it.
        if (upd.freeAt && m.phone) tx.set(db.collection('notifications').doc(), message('free_class', b.uid, m, [every, upd.creditsExpire ? `עד ${dayOf(upd.creditsExpire)}` : 'ללא הגבלת זמן'], { bookingId: ref.id }));
        return 1;
      });
    }
    // Only if nothing changed meanwhile; otherwise the next run looks at it again.
    await ses.ref.update({ counted: true }, { lastUpdateTime: ses.updateTime }).catch((e) => { if (e.code !== 9) throw e; });
  }
  return n;
}
