# CLAUDE.md — handoff for the next Claude session

Read this first. It is the project's memory: what exists, how to work on it, what was decided and what is still open.
**Keep it current**: when a decision is made or an open item changes, update this file in the same commit.

## What this is

The booking site of "לילינבלום 8 יוגה", an Iyengar-inspired yoga studio in Tel Aviv. The studio belongs to Shira Almog; Gilad Almog
(her husband) builds and runs the site with Claude. **Talk to Gilad in Hebrew.** The site's UI is Hebrew (RTL) and addresses
each customer in the feminine or masculine, as chosen in the personal area (see Decisions).

- Customer site: https://lili8yoga.com (timetable, booking and cancelling, waitlist, personal area, price list).
- Admin site: https://lili8yoga.com/admin (timetable, class dialogs, members, prices, payments, settings, admins).
- Also served at https://yoga-d9bd8.web.app.

## Accounts and hard rules

- Firebase project **`yoga-d9bd8`** (alias `prod` in `.firebaserc`), on Gilad's **personal Gmail**. Firestore and Functions
  are in `europe-west1`. Use the Firebase CLI (`npx firebase … --project prod`).
- **Never** use or overwrite Gilad's work Google login (`gcloud`, application-default credentials, the superplay.co
  account). Other production systems depend on it. This project has nothing to do with it.
- Code: private repo https://github.com/giladalmog-a11y/yoga-studio. **Push after every commit.**
- Never type passwords, codes or payment details for the user. Gilad or Shira handle accounts, terms, billing and contracts.
- Secrets (an SMS API token, a Grow API key) **never** go in git or in `functions/.env.yoga-d9bd8`. They go in Firebase
  Secret Manager: `npx firebase functions:secrets:set NAME --project prod`, read with `defineSecret`.
- Grow (payments) blocks direct calls from a laptop (Incapsula bot protection, 403). Don't try to get around it. Test Grow
  only through the deployed functions.
- In Grow's sandbox, Bit, Apple Pay and Google Pay charge **real money**. Test only with Grow's test card 4580458045804580.
- A Firebase test phone number was refused once by the permission system; don't add one.

## Stack and layout

Vanilla JS multi-page site built with Vite (root `web/`, output `dist/`), Firebase Hosting, Phone Auth (SMS code),
Firestore, Cloud Functions v2 (Node 22, ESM).

| Path | What |
| --- | --- |
| `web/index.html`, `web/src/customer.js`, `web/src/site.css` | Customer site |
| `web/terms.html` | Terms, cancellation and privacy (static) |
| `web/admin.html`, `web/src/admin.js`, `web/src/styles.css` | Admin site |
| `web/src/grow.js` | Opens Grow's payment wallet over the site (waits until their SDK is ready) |
| `web/src/login.js`, `phone.js`, `fb.js`, `util.js`, `icons.js` | Shared: SMS sign-in, phone field with country picker (Israel first), Firebase init, helpers, icons |
| `functions/index.js` | All server functions (booking, cancel, admin actions, payments, notifications) |
| `functions/payments.js` | Grow (Meshulam) integration: createPaymentProcess, notify parsing, approveTransaction |
| `functions/sms.js` | Waitlist SMS (InforU supported; `SMS_PROVIDER=none` now) |
| `functions/whatsapp.js` | WhatsApp templates through 360dialog (`WHATSAPP_TEMPLATES` = the ones switched on) |
| `functions/assistant.js` | The WhatsApp assistant (Claude): incoming messages, what it knows, its rules, the answer |
| `functions/messages.js` | Message building, class reminders and their times |
| `functions/gender.js`, `web/src/gender.js` | Form of address: name list and guess (server), `g(feminine, masculine)` for texts (site) |
| `functions/loyalty.js` | The free class after every N classes |
| `functions/time.js`, `functions/phone.js` | Studio time zone (Asia/Jerusalem) helpers, E.164 phone helpers |
| `firestore.rules` | Security rules. Clients read; almost all writes go through functions |
| `functions/.env.yoga-d9bd8` | Production function settings, tracked in git, **no secrets** |
| `.env.production` | Web Firebase config (public by design) |
| `scripts/seed.mjs`, `scripts/e2e.mjs` | Emulator seed data, end-to-end tests (180 checks) |
| `docs/SETUP.md` | Original go-live guide (Hebrew) |
| `docs/apple-pay/` | Apple Pay domain files from Grow (dev is live in `web/public/.well-known/`; prod is for go-live) |

## Design of the customer site (live since 2026-12-24)

- **Colours since 2026-12-25: peach `#f6bfa3` and dark teal `#134040`** (Gilad sent them, liked the sample and asked for them on the whole site, admin included). Where the notes
  below say dusty rose and plum, that was the look before; layout, fonts and illustration are the same. Tag `before-peach` = the last version in plum.
- **Illustration since 2026-12-25: Warrior II on a mat** (Gilad's idea), inline in `web/index.html`, instead of the seated figure.
- **Logo since 2026-12-25: an 8 that is also a person sitting cross-legged** (Gilad chose number 2 of `/logo8r`; an earlier one looked like a clothes hanger to him). Files in `docs/brand/`
  (teal, peach, peach on teal as SVG; `whatsapp-logo.png` for the WhatsApp Business profile, which Gilad uploads himself). On the site it is inline SVG, class `mark`, in both headers,
  the footer and `/terms`. The favicons use a thicker line. **Redrawn 2026-12-28** after feedback that it looked thick and squarish: same figure, a curve that bends gradually, line 3.8 instead of 4.6 (Gilad chose 2 of 3; the older drawing is still in `design/looks/`). No leaf icons any more (Gilad, 2026-12-25): info windows and "no classes" show the logo (`icon('logo')`), small texts an icon of their subject.

- **Gilad chose direction 5** and had it put on lili8yoga.com on 2026-12-24, on his explicit request, before Grow's site review ended. Dusty rose wall
  with a seated figure, plum buttons, the dates in a dark panel; M PLUS Rounded 1c for headings, Assistant for text. `web/src/site.css` was rewritten
  (no override layers; its variables are at the top) and also serves `/terms`. The browser icon is the logo in peach on teal
  (`?v=5` in its links makes browsers fetch it again; raise it when the icon changes). "שעון ישראל" and "תרגול לכל קצב…" were removed at his request.
- **Admin site in the same look** (Gilad asked on 2026-12-24): `web/src/styles.css` and `web/admin.html` only, no logic changed; same layout, tables and phone
  cards. Rose top bar without the illustration. Live since 2026-12-24, after he approved the screenshots.
- Undo: tag `before-redesign` is the last version with the old look (build it and deploy hosting), or roll back in Firebase Hosting's release history.
- Previews: `npx vite build --mode production`, then `npx firebase hosting:channel:deploy <name> --project prod --expires 30d --no-authorized-domains`.
  **Signing in can't work on a preview address**: it isn't an authorized domain in Firebase Auth. On 2026-12-24 Gilad reported
  `invalid-recaptcha-token` at sign-in while a preview was his latest link; which address he used wasn't confirmed.

## Design directions explored (`design/looks/`)

- **Gilad liked direction 2 on 2026-12-24** (`design/looks/2.html`: props illustration, peach wall, dark teal, butter yellow, Rubik, a colour
  per teacher). Next: carry the final choice over to the real customer site on this branch. Not on lili8yoga.com before Grow's review ends and he approves.

- He then asked for two more in the same spirit but different colours. The first pair (Neve Tzedek street, three women practising; in git history)
  was "a bit much", so `/4` and `/5` are now quiet: misty blue with window, blankets and mat; dusty rose with one seated figure. **Now narrowed to 2 and 5** (the link opens on 2;
  1, 3 and 4 still open by address). His decisions for the new design: spelling is **איינגאר**; the subtitle is only "סטודיו ליוגה"; the date strip,
  arrows, "היום" and the two filters work exactly as on the live site (`dates()` in `common.js` is a port of `customer.js`); delicate fonts
  (Suez One and Bona Nova were rejected, the latter as "a Torah font"): 2 = Fredoka light, 5 = M PLUS Rounded 1c 400/500 (light was too thin), body text Assistant in both.
  In 5 the date panel is the dark plum.
- On 2026-12-24 Gilad dropped the diary app below ("עזוב את זה"): **the current site and its features stay**, only the look is being explored.
- Three home pages with the same sample content: https://yoga-d9bd8--looks-4cqejikh.web.app (`/` = like the app screenshots he sent, `/2` = illustrated,
  colourful studio corner, `/3` = black on white, large serif type). Code: `design/looks/`, static, no build, no Firebase.
- `/6` (2026-12-25): Gilad sent two colours, peach `#f6bfa3` and dark teal `#134040`, and asked for a sample. A static snapshot of the current site, personal area included,
  with the palette and the illustration recoloured. **Chosen and live on both sites since 2026-12-25.**
- `/logos` (2026-12-25): eight logo sketches Gilad asked for to replace the leaf (lily, seated 8, one-line 8, 8 petals, doorway, the site's figure, ל with a raised arm, rolled
  blankets), as inline SVG. He liked number 3 (one-line 8) and asked for
  versions that are both an 8 and a pose: six of them at `/logo8`. He liked the crossed-legs one but it
  looked like a clothes hanger to him, so `/logo8r` has five rounder ones. **He chose number 2 there; live.**
- `/hero` (2026-12-25): seven other illustrations for the top of the site, which Gilad asked for, each inside the real header: lilies, downward dog, triangle with a block, savasana,
  the logo as one line, Iyengar props, sea at sunset; the current one last. Same viewBox as in `web/index.html` (phones show only x 226 to 974; wide screens cut y above about 118). **He chose to keep the current one (2026-12-25).** Then he asked for Warrior II (`/warrior`) and **put it on the site the same day**; the seated figure is in git history and at the end of `/hero`.
- `/7` (2026-12-28): Gilad asked for an idea for a palette of browns. The current site as a static snapshot: sand `#d9b795`, coffee `#4a2d1e`, cream `#f8f1e8`, rust `#96451f`, olive for the graph.
  **He chose to keep the current peach and teal (2026-12-28).**
- Publish: `npx firebase hosting:channel:deploy looks --config firebase.looks.json --project prod --expires 30d --no-authorized-domains`.

## Dropped: diary app preview (`design/`)

- Gilad asked on 2026-12-24 for a new look based on a yoga-diary app Shira uses, plus practice tracking and preferences. Take the design
  language only: not that app's logo, drawings or texts.
- Preview: https://yoga-d9bd8--design-5nf480tr.web.app (Hosting channel `design`, 30 days per deploy). **Everything in it is made up** and
  kept in the visitor's browser; it never talks to Firebase. The "הדגמה" button switches who is signed in.
- **Colours: indigo and lavender, chosen by Gilad on 2026-12-24** (not the studio green).
- Code: `design/` (its own Vite config; `store.js` = demo data and sums, `app.js` = screens, `charts.js`, `app.css`).
- Local: `npx vite --config design/vite.config.js` (port 5174). Publish: `npx vite build --config design/vite.config.js`, then
  `npx firebase hosting:channel:deploy design --config firebase.design.json --project prod --expires 30d --no-authorized-domains`.
- **Don't move it to lili8yoga.com** until Grow finish their site review and Gilad approves the design.
- Real version still needs: storage and rules for the diary, goals, self-assessment and preferences; reminders, quiet hours and form of address
  in the WhatsApp messages and the assistant (templates in the masculine need Meta's approval); real sign-in, booking and payment wired in;
  the privacy text updated (diary data).

## Data model (Firestore)

- `classes/{id}`: weekly class `{name, day (0=Sun), time 'HH:MM', dur, cap, teacher, style, level, desc, active}`.
  A **one-time class** also has `date: 'YYYY-MM-DD'` and only happens on that date. Everything matching classes to dates
  checks `c.day === dow(d) && (!c.date || c.date === d)` (customer `classesOn`, admin `onDate`, server `bookFor`).
- `sessions/{date}_{classId}`: one occurrence: counts, cap, teacher, startAt, cancelled. Created lazily.
- `bookings/{sessionId}_{uid}`: `status` booked | wait | cancelled, `paidWith` credit | monthly | free.
- `members/{uid}`: `{name, email, phone (E.164), credits, creditsExpire, unlimitedUntil, note, trialGiven, gender, punches, freeAt, notifs}`. `gender` ('f' / 'm') = how to address her or him.
  `notifs` = her own message choices, `{<template>: true|false, reminders: [...]}`, only what she changed. The member may write only these two fields.
- `admins/{+9725…}`: admin by phone. `owner: true` = senior admin ("ראשית"): can't be removed and is set only outside the
  site (Gilad and Shira). Admins added from the settings page are regular and removable.
- `orders/{id}`: purchases (`provider` grow | manual, `status`, `test`, `payDetails`). `products/{id}`: price list.
- `settings/studio`: name, address, cancelHours, bookDays, trialCredits, loyaltyEvery, debtAfter, debtMax, onlinePayments, teachers, styles.
- `settings/texts`: texts of the customer site that were edited in the admin settings (`web/src/texts.js` has the originals and the keys). Missing or empty = the original.
- `bot/config`: the assistant's `{on, info, alerts}`. `chats/{+972…}`: `{pausedUntil, needsReply, needsReplyText, …}` with `messages/{id}` (server only,
  deleted after 30 days by TTL on `expireAt`). `botUsage/{date}`: daily limits.
- `settings/messages`: `{<template>: false}` = that automatic WhatsApp message is switched off (admin site, tab "התראות וואטסאפ"). Missing = on.
  This is the default for everyone; `members.notifs` wins over it, in both directions (`wants()` in `messages.js`, `getsMsg()` in `customer.js`).
  `reminders`: when to remind about a class, a list of `'evening 20:30'` (the day before, 16:00 to 21:30; plain `'evening'` = 19:00) and whole hours before the class. Missing = `['evening']`.
- `notifications/{id}`: triggers a message: WhatsApp when it has `template`, else SMS.

## Working on it

Local environment (emulators, never touches production):

```bash
export JAVA_HOME=~/.local/jre/Contents/Home   # the emulators need Java; install a JRE on a new machine
npx firebase emulators:start --project demo-yoga --only auth,firestore,functions
node scripts/seed.mjs --emulator --admin 0500000000   # test data; 0500000000 becomes a senior admin
npx vite --port 5173 --strictPort                     # http://localhost:5173 and /admin.html
node scripts/e2e.mjs                                  # must stay 180 passed (on freshly seeded data; a second run on the same data fails some)
```

The tests need two untracked files. `functions/.env.local`: `PAYMENT_PROVIDER=mock`, `PUBLIC_URL=http://localhost:5173`,
`WHATSAPP_TEMPLATES=` all eighteen names, `D360_BASE_URL=http://127.0.0.1:5999`,
`ANTHROPIC_BASE_URL=http://127.0.0.1:5999`, `BOT_DEBOUNCE_MS=1200`. `functions/.secret.local`: `D360_API_KEY=local-test`,
`ANTHROPIC_API_KEY=local-claude`, `WA_WEBHOOK_TOKEN=local-hook`.

SMS codes in the emulator: `curl http://127.0.0.1:9099/emulator/v1/projects/demo-yoga/verificationCodes`.

Deploy:

```bash
npx vite build --mode production
npx firebase deploy --only hosting --project prod --non-interactive
npx firebase deploy --only functions:<name>[,functions:<name2>] --project prod --non-interactive
npx firebase deploy --only firestore:rules --project prod --non-interactive
```

Workflow: test locally on a phone width (375) and on desktop, run e2e, deploy, check the live site, commit with a message
that explains why, push. Gilad doesn't want desktop layouts changed when he asks for mobile fixes.

## Things learned the hard way

- **Live Firestore snapshots can lag or arrive out of order after a function write.** The UI applies the server's answer
  at once and holds it ~30s: customer bookings (`overrides`), the balance (`memberOv`), the admin class window
  (`dlgOv` / `dlgAdd`). Keep this pattern for any new action.
- **The name window closes by the answer of `saveProfile`** (`S.savedProfile`), not by the listener: on 2026-12-25 it stayed open for a new customer after saving.
  To reproduce a late listener: Firestore's `disableNetwork(db)` just before the tap (functions still answer).
- **On a weak connection a Firestore listener first reports a missing document from its empty cache.** Don't read that as
  "new customer": the name popup jumped at existing members. Trust "doesn't exist" only when `!metadata.fromCache`.
  Same for the admin check: a failed read is "unknown", not "not an admin" (the admin button used to vanish).
- **Never let a form save before its saved values are in it.** On 2026-12-22 the settings form was saved while still empty on a
  slow connection: it wiped the teachers and address, set cancelHours and trialCredits to 0. It is now locked until loaded.
- **Forms save only the fields that were changed** (`changes()` in `admin.js`), and a balance edit is applied as a difference in a
  transaction, so a purchase or booking made while the form is open isn't overwritten. An emptied number is an error (`numOf`),
  not a 0. Keep this for any new form. The weekly class form still sends all its fields (last save wins between two admins).
- **Never attach Firebase's invisible reCAPTCHA to the send button.** It kept hold of it, so after one failed attempt "שלחו לי קוד"
  did nothing until a reload (a customer got stuck, 2026-12-22). `login.js` gives it a new element per attempt, retries once when
  Google rejects the check, notices a closed picture puzzle, and shows the error code for unknown failures. Ask for that code.
  To test without sending an SMS: an Iranian number (+98) is refused by region (`operation-not-allowed`). US numbers now get a real, paid
  SMS. Don't solve puzzles.
- **`auth/error-code:-39` at sign-in = Google refused to send the SMS** (503 from `SendVerificationCode`; anti-abuse layer or SMS gateway).
  Happened to a friend of Gilad's on 2026-12-22, 4 attempts, while SMS to Gilad had worked the same day. Same report from another Israeli
  site: firebase-js-sdk issue 10572. Google's advice there: reCAPTCHA Enterprise SMS defense, and a Firebase Support ticket. **SMS defense is ON since
  2026-12-22 (~21:45), with Gilad's approval**: reCAPTCHA Enterprise API, `roles/identitytoolkit.serviceAgent` for Google's identitytoolkit
  service agent, "SMS defense" switched on by Gilad in the reCAPTCHA console, and `recaptchaConfig` in `admin/v2/projects/yoga-d9bd8/config`:
  `phoneEnforcementState: ENFORCE`, `useSmsTollFraudProtection: true`, block above score 0.7 (the most lenient Google advises). The live site
  uses it (checked with a US number, refused by region as expected); the refused
  friend signed in at 21:44, three minutes after it was switched on (21:41), and Google logged the check as passed. One send to an Israeli
  number had also succeeded at 21:37, before the switch, so the block may have been easing by itself.
  ENFORCE has no fallback. **To turn off**: PATCH that config with `updateMask=recaptchaConfig.phoneEnforcementState,recaptchaConfig.useSmsTollFraudProtection`,
  values `OFF` and `false`; the site then uses the old check by itself. Free up to 10,000 checks a month. Metrics:
  `identitytoolkit.googleapis.com/recaptcha/verdict_count` and `sms_tf_risk_scores`. Guide: docs.cloud.google.com/identity-platform/docs/recaptcha-tfp. Count failures: Cloud Monitoring,
  `serviceruntime.googleapis.com/api/request_count`, service identitytoolkit, method SendVerificationCode, by response code.
- **Android may offer "lili8yoga" as the sign-in code**: Google's SMS ends with the site's domain, which has a digit, and the text is
  read-only. The code field in `login.js` takes only six digits (also from a whole pasted message) and explains otherwise. No regex
  lookbehind there: old iPhones fail to load the file. Only sending our own codes would change the suggestion itself.
- **Native `<input type=time>` and `<input type=date>` flip in RTL** (11:00 was saved as 00:11). Use the dropdown helpers
  `timeSelect` and `dateSelect`/`readDate` in `admin.js`.
- **Grow's `growPayment.init()` returns before the SDK is ready** (about 2s later on a cold load). Calling
  `renderPaymentOptions` early fails at once with a technical error. `grow.js` waits and retries; keep that.
- While a payment opens, the dialog stays with the button "thinking" until Grow's `onWalletChange` says `open`, then closes;
  the page behind is locked (`html.wallet-open`) until `close`. Grow's code is loaded early, near the price list
  (`VITE_GROW_ENV`). `paintPaying()` restores the button state after each render.
- A `<dialog>` opened with `showModal` hides page-level toasts; `toast()` moves itself into an open dialog.
- Hover colors live inside `@media (hover:hover)`, or phones show a sticky hover after a tap.
- On phones the admin members, prices and payments tables are cards (`.cards`, `c-main` / `c-end` / `c-end2` / `c-act`,
  `.mob` lines); desktop tables are unchanged.
- Date and time in mixed Hebrew text flip; write "21.12.26, בשעה 23:06" or wrap in `<bdi dir="ltr">`.

- **Settings that vanish can be read back**: point-in-time recovery lets a REST read of a document take `?readTime=` (whole minutes,
  last 7 days). That is how the wiped settings were restored on 2026-12-22.
- If Google Pay doesn't show in Grow's form, it isn't necessarily a fault: Grow shows it only when Google says the browser is ready.

## Decisions (with Gilad)

- **Refunds** (`web/terms.html`, section 5): Gilad asked for none; the consumer law doesn't allow that online. Card or single
  class: 14 days, unused entries only, fee of 5% or 100 ₪ (the lower), then nothing. Monthly: any time, pro rata. Purchase age 18.
  Written from an unofficial copy of the law; a lawyer should review it. If the policy changes, update the page and its date.
- Every online purchase goes through `openCheckout` (summary and terms checkbox). The server refuses without `terms: true` and
  saves `termsAt` on the order.
- **The purchase summary also asks for first name, last name, country and email** (phone shown, read only), since 2026-12-30: Grow's site review demands them before the payment. Gilad agreed to add country and email.
  `payerBlock()` / `readPayer()` in `customer.js`; `createCheckout` checks and saves them on the member (`email`, `country`), so later purchases show one line with "שינוי". Country isn't sent to Grow (no such field).
  **Gilad doesn't want a payment page that opens without signing in** (2026-12-30).
- The teacher's initials on class cards were removed. A class with no teacher shows only its length.
- SMS sign-in is **open to foreign numbers** (Gilad, 2026-12-23: tourists come with foreign phones). It replaces "Israel only". Google's
  region policy now allows every country except IQ, IR, AF; it was changed in the console, not by Claude. The guard against SMS fraud is
  now SMS defense, so if that is ever turned off, limit the countries again first. A foreign sign-in hasn't been confirmed yet. Grow gets
  no phone for foreign numbers (`toLocal`), untested there.
- First sign-in asks for the **full name only** (no email; the first online purchase asks for it). Email is optional in "עדכון פרטים" in the personal area.
- **Form of address (Gilad, 2026-12-24)**: "איך לפנות אליך" in the personal area (his wording, 2026-12-25). Default: guessed from the first name when she or he registers (`guessGender`, a fixed
  list of about 2,900 names in `functions/gender.js`, no AI at runtime; names common to both, like טל and גל, and unknown ones are feminine because most customers are women). Members from before
  get the guess at their next visit (`fillGender`). **Every new text to a customer needs both forms**: `g('…', '…')` on the site (inside a function, not a constant), neutral wording in server errors.
  The assistant gets "לשון פנייה" with the balance, and `askRelay` gets it too. Before anyone signed in on a device the site is feminine. The admin site isn't affected.
  WhatsApp: only texts that differ have a second template `<name>_m` (`MALE` in `messages.js`): `welcome_m`, `waitlist_promoted_m`, `class_reminder_m`, `class_reminder_soon_m`. **Approved, and on since 2026-12-26.**
- **Free class after N classes (Gilad, 2026-12-24)**: progress bar in the personal area under the balance figures; N in the admin settings (`loyaltyEvery`, 3 to 99, his limits; default 10 was
  Claude's choice). `countClasses` (every 15 minutes) counts classes that ended: one punch per booking paid with an entry (trial and free ones too), no-shows included, monthly plan not included
  (Claude's reading of his "ניקובים"; he was told). At N the free entry joins the card by itself and the card is valid for at least 30 more days. An entry given back after the class takes the punch back.
  Counting started on 2026-12-24, no history. Admins can correct the count in the member's edit dialog (up to N-1; a free class is given by adding an entry). WhatsApp message `free_class` (Gilad asked, 2026-12-24), queued by `countPunches` with the grant, so up to 15 minutes after the class ends.
  **On since 2026-12-26**; Meta moved it to MARKETING, so it may not reach everyone.
- **Editable texts (Gilad, 2026-12-25)**: "טקסטים באתר" in the admin settings: title and body of the windows "הסטודיו" and "פעם ראשונה ביוגה?", the box "לפני שמגיעים" (title, clock line, shirt line), the body of "מדיניות ביטולים".
  `{שם}`, `{כתובת}`, `{שעות}` are filled in from the settings. Only text: the rules themselves, `/terms` and what the assistant says don't follow it. An edited policy is the same for women and men.
- **Class styles are a list in the admin settings** (Gilad, 2026-12-25; under the teachers, separated by commas; missing = the four original ones). `web/src/style.js` serves both sites. A class stores the label;
  older ones have a key (`vinyasa`…). Not chosen = found in the class's name, else "יוגה". A style taken off the list stays on classes that chose it, like a teacher. Added styles get one of four colours by their place in the list.
- **"כניסות עד היום" in the admin members table (Gilad, 2026-12-25)**: classes that took place and she was registered to, cancelled ones out, no-shows in; the same count as for the debt.
  `loadVisits()` in `admin.js` asks Firestore for a count per member when the tab opens (index uid + status + date). Read only, not in the edit dialog, as he asked.
- **"ההתמדה שלי" (Gilad asked for a graph of how consistent he is, 2026-12-25)**: `web/src/steady.js`, under the free-class bar: classes per week, last 12 weeks, and weeks in a row with at least one.
  Computed in the browser from her bookings (nothing new is stored; `myBookingsQuery` now loads 12 weeks back). Monthly plans count too. No-shows count, because "הגיעה" is optional. Oldest week on the right, like the day strip.
- **Personal area in colour, but not too much** (Gilad, 2026-12-25; it was all white boxes): balance teal, free class peach, graph sage, buttons and the list white.
- Payments: Grow API plan with the in-site Growin Wallet SDK (best customer experience over cost).
- Rooms ("אולם"), add-to-calendar and the "השיעורים הבאים" filler were removed at Gilad's request. Don't bring them back unasked.
- Cancelling a **one-time** class: nobody registered → it leaves the timetable (`active: false`); someone registered → it
  stays, marked "בוטל", and entries are refunded. Members get no message when a class is cancelled, so the mark matters.
- **Removing a weekly class** ("הסרה ממערכת השעות", `adminRemoveClass`) also cancels its coming dates: bookings cancelled, entries back, `class_called_off` sent if that message is on.
  **Gilad keeps `class_called_off` switched off** (asked 2026-12-30), so the studio tells registered people itself; don't ask again.
  Before 2026-12-30 the bookings stayed, and Gilad was reminded of a class that was gone (`גדדגגד`). Bookings left from earlier removals were not cleaned up; only Gilad's own had any.
- **A booking keeps the class's name and time from when she registered.** Never show those: use the session's (`asNow()` in `customer.js`). Until 2026-12-30 "השיעורים הקרובים שלי" showed the old time after the studio changed it.
- The top banner (photo, slogan, "לשיעור הבא שלך", address link) was removed on 2026-12-22 at Gilad's request; the page opens with the
  timetable.
- Class cards on phones are compact (three lines, about 105px; four when a status or style doesn't fit after the name), without smaller
  fonts. **The button stands alone at the side, centred, nothing above or below it** (Gilad, 2026-12-22). The style comes after the name
  and is hidden when the name already contains it (`.in-name`); a status (`.phone-state`) takes its place. Check at 360px too.
- The day strip scrolls sideways (Gilad, 2026-12-23): all open weeks in one row, seven days showing. The date label and arrows follow what
  is in view; scrolling alone doesn't change the chosen day. `renderWeek` rewrites the strip only when it changed, or a live update cuts a swipe.
- Header subtitle: only "סטודיו ליוגה". The spelling is **איינגאר** everywhere.

## Open items (update as they change)

1. **Grow sandbox**: card payment works end to end on the live site (2026-12-22, real Wallet pageCode `6c0d7eb86a18`): the
   wallet opened, Grow notified the server and the order became `paid`. **Apple Pay fails** in Safari on the Mac; the exact
   message isn't known. Our side looks right (the dev domain file is served unchanged with a 200), so ask Grow whether they
   registered lili8yoga.com for Apple Pay. Apple Pay, Bit and Google Pay charge real money even in the sandbox.
   **PayBox can't be completed in the sandbox** (Grow's docs: production only); on a phone its button opens a `test-app.link`
   address (PayBox's test app). Not a bug of ours. Test it after go-live, on a phone and on a computer (QR code).
   A Bit payment also went through (2026-12-22, order `paid`, 70 ₪).
   **2026-12-26: Gilad reports Apple Pay now opens** (he didn't approve the payment, so a completed one is still unseen: no order has
   `payMethod` Apple Pay). Likely since Grow approved the domain on 2026-12-23. Still the sandbox; no production identifiers yet.
2. **Grow production: waiting for Grow** (as of 2026-12-22). They issue the production identifiers only after a review of the
   integration and the site, "several business days" (https://developers.grow.business/reference/live-environment.md). Gilad has
   the request text for support@grow.business; check with him that it was sent. What the review needs from the site is live:
   `/terms`, footer with phone, terms and "ביטול עסקה", and the approval checkbox.
   **2026-12-23: Grow approved the domain in the test environment** and asked for a confirmation, the site address and a video of a
   payment (Gilad records and sends; then up to two business days). Checked for the answer: the site and `/terms` cover every
   item of their list (https://grow.business/Site_check, a PDF); `getTransactionInfo` / `getPaymentProcessInfo` aren't used; all four
   paid sandbox orders got one notification each, no resend and no "did not confirm" warning, so approveTransaction worked
   (example: transactionId 587740). `approvedAt` on the order records the approval;
   until it's set, each resend from Grow retries it (without crediting again).
   **2026-12-24: Grow confirmed the wallet transactions work**; the site is in review (up to two business days). After that they set up the account and send
   the production identifiers.
   **2026-12-30: the review came back with three failures**: no payment page, no terms approval in it, no link to the terms in it; everything else passed. The approval and link existed, but only after
   signing in, so the reviewer probably never got there (inferred). Name, phone, country and email fields were added the same day. Gilad asks for the re-check himself from the report's link, and should tell
   Grow that the page appears only after signing in with an SMS code; the report's form has no room for a note.
   **When the identifiers arrive:**
   1. `functions/.env.yoga-d9bd8`: production `GROW_USER_ID` and `GROW_PAGE_CODE`, `GROW_BASE_URL=https://secure.meshulam.co.il`.
      If they also give an apiKey: the code doesn't send one yet; it goes in Secret Manager, never in chat or git.
   2. `.env.production`: `VITE_GROW_ENV=PRODUCTION`.
   3. Copy `docs/apple-pay/production-…` over `web/public/.well-known/apple-developer-merchantid-domain-association`.
   4. Build, run e2e, deploy hosting and functions together (`createCheckout`, `paymentNotify`).
   5. Gilad makes one small real purchase per method: card, Bit, Apple Pay (Safari), Google Pay (Chrome on a computer works,
      no Android needed), PayBox (phone and computer). Then he cancels them with Grow. A temporary cheap product is the easy
      way; hide it afterwards, since customers see it too.
   `onlinePayments` has been **on for everyone since 2026-12-22, still on the sandbox**. Gilad knows and chose to leave it: anyone
   with the test card gets real entries for free, and Bit / Apple Pay / Google Pay may charge real money. Don't send the
   site to customers before production.
3. **SMS provider**: probably not needed: every message now goes by WhatsApp and sign-in codes go through Firebase. `sms.js` supports
   InforU; Global SMS or TextMe are cheaper options that need a small adapter. The token goes to Secret Manager.
4. **Domain lili8.yoga** (bought 2026-12-21): after Grow is live, make it the main address. It must cover the Grow notify
   URL (keep `lili8yoga.com/api/paymentNotify` serving without a redirect, or give Grow the new one), Apple Pay
   verification for the new domain, Firebase Auth authorized domains, and `PUBLIC_URL`.
5. **WhatsApp**. The studio's own number, 050-2405854 (eSIM in Gilad's phone, account opened 2026-12-22), works both in the
   WhatsApp Business app (Shira answers there) and through the API ("coexistence"), via **360dialog** (€49 a month). Connected and
   checked 2026-12-22: the app still works and the API key is accepted.
   - **The assistant (Gilad asked for it on 2026-12-23, replacing "no bot" of the day before): answers questions, and since 2026-12-25 books and cancels (next item).** It may tell a
     customer her own balance (found by her number), and may answer every number. Checked with 25 questions to the real model (`scripts/try-assistant.mjs`, with the emulators running; run it after changing the rules). The server sends it the timetable with where there is room (never numbers), prices, policy, Shira's notes and the
     balance. It hands injuries, pregnancy, refunds, complaints and anything it doesn't know to Shira; those chats are listed in the admin
     settings ("העוזרת בוואטסאפ", with the switch and the notes). After Shira answers from the app it is quiet in that chat for 12 hours.
     Messages API, one call per answer and one more per action (`claude-opus-5-6`, low effort, refusal fallbacks on); limits: 500 answers a day, 40 per number.
     Names and phone numbers from the account aren't sent to Claude, and ID/card numbers are blanked before saving. The policy text in
     `assistant.js` repeats `/terms`: change both together.
     Meta (policy read 2026-12-23): automation is allowed within 24 hours if there is a clear way to reach a person; platforms whose main product is an AI
     assistant are barred, and a studio's own support bot isn't mentioned.
     **Live since 2026-12-23**: switch on, webhook set (`scripts/wa-webhook.mjs` shows it), Claude key is version 2 of `ANTHROPIC_API_KEY`
     (version 1 is junk). The notes live in `bot/config` and are edited in the admin site (Gilad edits them: never overwrite);
     `docs/assistant-info.txt` is a copy for `try-assistant.mjs`. Gilad
     confirmed from his phone that it answers. **Tone (Gilad, 2026-12-23): matter-of-fact, no humor.** A freer, joking version
     was live for a short while; he disliked it and asked for the earlier rules back (the freer ones are in git, 'speaks more freely'). General yoga questions (food
     before class, styles, poses) it answers itself, at his request; facts about the studio come only from its data. Shira's replies from the app do arrive (`smb_message_echoes`, seen 2026-12-22/23) and set the pause. If a fresh key is stored, redeploy `answerWhatsApp`.
     **It also gets the automatic messages she was sent in the last 3 days** (`summary()` in `messages.js`, without her name; since 2026-12-24). Before that it
     answered "תודה" after a booking confirmation with "news" about the same class. A thank you gets one short sentence, and it doesn't correct earlier
     answers on its own when the timetable changed, only when asked or when she is about to come at the old time.
   - **Booking and cancelling by WhatsApp (Gilad, 2026-12-25)**: tools `book_class` and `cancel_class` in `assistant.js` call the site's own `bookFor` / `cancelBooking`, so the
     same rules apply. Who she is comes only from the WhatsApp number; nobody can book or cancel for someone else, and a number without an account is sent to the site first.
     **His rule: it never says how many people are in a class that isn't full.** The numbers aren't sent to Claude at all ("יש מקום" / "מלא"), and it doesn't give waitlist numbers either. Keep it that way.
     A full class: the waitlist only when she asks for it. Late cancellation: the server refuses until she was asked (`chats.lateAsked`), whatever Claude says. Its answer is the only
     confirmation: no `class_booked` / `booking_cancelled` / `waitlist_joined` message on top (Claude's choice, Gilad was told); if Claude fails after acting, a fixed text tells her. Buying stays on the site.
     Bookings carry `bookedBy: 'assistant'` ("נרשמה בוואטסאפ" in the admin class window). Whole conversations with the real model: `scripts/try-booking.mjs`; run it and `try-assistant.mjs` one after the other, not together.
   - **Debt for regulars (Gilad, 2026-12-25)**: 0 entries, at least 10 past classes she was registered to (cancelled ones don't count, no-shows do), and she books through the assistant: she is told to buy
     a card on the site, and offered to book on debt instead. The two numbers are in the admin settings since the same day, at his request (`settings/studio.debtAfter` = 10, `debtMax` = 5, 0 = off; `debtRules()` in `functions/index.js`), never on the site, never for the waitlist. The server refuses until the offer was made (`chats.debtOffered`).
     `members.credits` is simply negative (shown as such in both sites; `debt: true` on the booking), so the next card, a free class or a cancellation in time covers it. A monthly plan doesn't.
     **Buying while in debt (Gilad, 2026-12-25)**: a card that doesn't cover the debt plus one entry isn't sold; a dialog says so and offers those that are enough (`openTooSmall` in `customer.js`, and `createCheckout` refuses).
     **Since 2026-12-27 (Gilad) the same dialog has a button to buy it anyway, only to pay the debt back**: `debtOnly: true` to `createCheckout`, saved on the order; no class is booked after it.
     A monthly plan is offered too, since it lets her book. If no card on sale is big enough she may still buy. Desk sales in the admin site aren't limited.
     Any check of an expired card must look at `credits > 0` first, or a debt disappears.
   - **Shira in the loop (Gilad, 2026-12-23)**: when the assistant hands a chat over, `passToShira` alerts the numbers in `bot/config.alerts` (Shira's private
     one; editable in the admin site), once per wait and again after 2 hours. **She can answer by replying to the alert**: `relay()` finds the customer by the
     quoted message (or the only one waiting; with several it asks her to quote), Claude words her answer without adding facts, it is sent, and she
     gets a copy of what was sent. The assistant then goes on with the customer.
     **What the customer hears (Gilad, 2026-12-23)**: that the assistant is going to check with Shira and will come back to her, and that it can take a while
     because Shira is not always near her phone; then "בדקתי עם שירה: …". If Shira answers from the Business app she has taken over, and the assistant is quiet. Only those numbers can do this. More than 24 hours after the customer's
     last message it goes out as the template `answer_from_shira` (`_en` when the answer is in English; both on since 2026-12-24). Not yet confirmed on real phones.
     The alert is free text if she wrote to the studio's number in the last day; otherwise the template `customer_waiting` (on since 2026-12-24).
     The Business app is on Gilad's phone; Shira needs it as a linked device only to see whole chats or answer directly.
   - Nine templates for customers, texts in `docs/whatsapp-templates.json` (Hebrew, UTILITY): `welcome`, `class_booked`, `booking_cancelled`,
     `waitlist_joined`, `waitlist_promoted`, `class_called_off` (by the studio), `class_time_changed`, `purchase_received` (site or desk), `class_reminder`
     (`eveningReminders`, every 15 minutes, at the times chosen in the admin site; skips anyone registered in the last 3 hours).
     `notify()` in `functions/index.js` queues each one in the same transaction as the action; nothing is sent about a class that
     already started, or when she leaves a waitlist herself.
   - **All 18 templates are approved and on** (12 on 2026-12-24, the other six on 2026-12-26). A template is sent only if its name is in `WHATSAPP_TEMPLATES` (`functions/.env.yoga-d9bd8`; deploy
     `sendNotification` and `answerWhatsApp` after a change). **On since 2026-12-24, `welcome` since 2026-12-25.** Gilad confirmed on his phone that messages arrive after booking/cancelling (2026-12-24).
     **Gilad's decision (2026-12-24): keep as MARKETING** the four Meta moved there (`welcome`, `booking_cancelled`, `waitlist_promoted`, `class_called_off`); don't
     reword them. He was told that Meta limits marketing per person (error 131049) and may not deliver, so the site also says to check the personal area, and for a
     class called off it is safest to tell the registered women directly too. `VITE_WHATSAPP=on` since then.
     `welcome`: approved and switched on 2026-12-25, for new sign-ups only (nobody who joined earlier gets it). Men get `welcome_m` since 2026-12-26.
     Editing: change the file, then `wa-templates.mjs edit <name>` (once a day, 10 times in 30 days; it is reviewed again). A deleted name is blocked for 30 days.
     **Lesson (2026-12-24)**: only `sendNotification` had been deployed, so bookings queued no message (the other functions were from before the messages,
     and `eveningReminders` didn't exist live). All functions were deployed that day. After changing shared code (`notify()`, `messages.js`) deploy `--only functions`, all of them.
     Status, and submitting what is missing: `npx firebase functions:secrets:access D360_API_KEY@2 --project prod | node scripts/wa-templates.mjs [submit]`.
     **Spelling (Gilad, 2026-12-23): לילינבלום**, two yods before the nun, everywhere.
     `class_booked` tells her to bring a water bottle, while Gilad's notes say there is nothing to bring: ask him.
     The business is still "Not Verified" at Meta (checked 2026-12-23). **2026-12-28: 360dialog (partner-led verification, PLBV) asked for three things**: a current VAT
     certificate (the one sent was temporary, from 2021), the legal name and full address on the site (done: footer and `/terms`; keep them there), and a full screenshot of
     Meta's Business info page. Gilad uploads the documents at https://app.360dialog.com/plbv. Their docs allow three attempts, so send everything together.
     360dialog's own screen may show fewer templates than exist (2026-12-23: 4 of 12, only those Meta had recategorized); trust the script, which asks Meta.
   - **Switches for each message (Gilad asked for it on 2026-12-24)**: "התראות וואטסאפ", its own tab in the admin site, nine customer messages and the alert to Shira (which also
     covers its free-text form). `sendNotification` checks `settings/messages` when sending and marks the document `off`. The customer site stops promising a
     message that is off (`WA()` in `customer.js`). The list and descriptions are `NOTIFS` in `admin.js`, the texts come from `docs/whatsapp-templates.json`; a new template
     must be added to `NOTIFS`, to the list in `openNotifs` (`customer.js`) and to `firestore.rules`.  The assistant's answers have only its own switch.
   - **Each customer's own choice (Gilad, 2026-12-25)**: button "התראות וואטסאפ" (his wording, 2026-12-25, in both sites) in the personal area, same switches and reminder times without the texts. What Shira sets is the
     default. **His rule (2026-12-25): once a customer changed a specific message (or the reminder times), nothing the admin does later affects it for her; whatever she never touched follows
     the admin.** The "changed by her" flag is the key's presence in `members.notifs`, so never write defaults into it. An open window follows live changes (`showNotifs`). The welcome isn't listed (already sent by then), nor messages still in `AT_META`; reminder times that need `class_reminder_soon` are offered only once it is approved.
     The row of times is shared by both sites: `web/src/reminders.js`.
   - **Reminder times (Gilad, 2026-12-24)**: up to four, chosen in the same tab; `reminderTimes()` in `messages.js` works them out. Nothing goes out between 22:00 and 7:00:
     it moves to 21:00 the evening before, or is dropped if another reminder is due that evening (Claude's choice, Gilad was told). The approved `class_reminder` says "מחר", so a
     reminder on any other day uses the template `class_reminder_soon` (on since 2026-12-26). A new template that waits for Meta goes in `AT_META` in `web/src/reminders.js`, so the sites say so or hide it; once approved: add it to
     `WHATSAPP_TEMPLATES`, remove it from `AT_META`, deploy functions and hosting.
   - Suggested to Gilad, not built: "your card is about to expire".
   - **360dialog refuses messages sent in the same moment** (429 "Too many requests for one number", 2026-12-24; not in their docs, the cause is inferred: the
     customer's answer and Shira's alert left in the same second). `whatsapp.js` retries a 429 up to five times; if an alert to Shira still fails, the customer's next message alerts again.
   - API facts (docs.360dialog.com): `https://waba-v2.360dialog.io`, header `D360-API-KEY`. The key is the secret `D360_API_KEY`
     (version 2; version 1 is junk; it ends with a newline, so trim it); a new key in the Hub revokes it. The webhook must answer 200 within 5 seconds.
     Free text is allowed within 24 hours of her last message; the first 1,000 a month are free.
     New numbers: 250 people a day. An empty balance returns 403 `insufficient_balance`.
   - Open the app at least every 13 days and never uninstall it, or the connection drops.
   - Marketing messages would need opt-in and opt-out.
6. (Done 2026-12-22) The waitlist texts no longer promise an SMS; see `VITE_WHATSAPP` in item 5.
7. **Contact phone** on the site (footer in `web/index.html`; `web/terms.html`, including its WhatsApp cancellation link) is the
   studio's WhatsApp Business number, 050-2405854, since 2026-12-22. Someone must watch it: cancellation requests arrive there.
8. **Leftovers**: test classes on the live timetable (`גד`, `גדדגגד`, `נסיון`) are Gilad's to remove. A 70 ₪ Bit payment from testing
   (2026-12-22, asmachta 184370756) was probably a real charge; Gilad was told to check and ask Grow to cancel it.

## Backups

- Firestore: delete protection, point-in-time recovery (7 days), daily backups kept 7 days.
- Code and settings: GitHub. The site keeps running if Gilad's computer is lost.

## On a new computer

1. Install Node 22 and git (and a Java runtime for the emulators).
2. Get the code. The old deploy key belonged to the old Mac: delete it (repo Settings → Deploy keys), create a new key
   (`ssh-keygen -t ed25519 -f ~/.ssh/yoga_studio_deploy`), add it as a deploy key with write access, add a `github-yoga`
   host alias in `~/.ssh/config`, then `git clone git@github-yoga:giladalmog-a11y/yoga-studio.git`.
3. `npm install` and `npm --prefix functions install`.
4. Gilad signs in to Firebase himself with his personal Gmail: `npx firebase login`.
5. Open Claude in the folder and continue from "Open items".
