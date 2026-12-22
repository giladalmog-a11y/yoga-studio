# CLAUDE.md — handoff for the next Claude session

Read this first. It is the project's memory: what exists, how to work on it, what was decided and what is still open.
**Keep it current**: when a decision is made or an open item changes, update this file in the same commit.

## What this is

The booking site of "לילנבלום 8 יוגה", an Iyengar-inspired yoga studio in Tel Aviv. The studio belongs to Shira Almog; Gilad Almog
(her husband) builds and runs the site with Claude. **Talk to Gilad in Hebrew.** The site's UI is Hebrew (RTL) and addresses
customers in the feminine.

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
| `web/src/login.js`, `phone.js`, `fb.js`, `util.js`, `icons.js` | Shared: SMS sign-in, Israeli phone field, Firebase init, helpers, icons |
| `functions/index.js` | All server functions (booking, cancel, admin actions, payments, notifications) |
| `functions/payments.js` | Grow (Meshulam) integration: createPaymentProcess, notify parsing, approveTransaction |
| `functions/sms.js` | Waitlist SMS (InforU supported; `SMS_PROVIDER=none` now) |
| `functions/time.js`, `functions/phone.js` | Studio time zone (Asia/Jerusalem) helpers, E.164 phone helpers |
| `firestore.rules` | Security rules. Clients read; almost all writes go through functions |
| `functions/.env.yoga-d9bd8` | Production function settings, tracked in git, **no secrets** |
| `.env.production` | Web Firebase config (public by design) |
| `scripts/seed.mjs`, `scripts/e2e.mjs` | Emulator seed data, end-to-end tests (57 checks) |
| `docs/SETUP.md` | Original go-live guide (Hebrew) |
| `docs/apple-pay/` | Apple Pay domain files from Grow (dev is live in `web/public/.well-known/`; prod is for go-live) |

## Data model (Firestore)

- `classes/{id}`: weekly class `{name, day (0=Sun), time 'HH:MM', dur, cap, teacher, style, level, desc, active}`.
  A **one-time class** also has `date: 'YYYY-MM-DD'` and only happens on that date. Everything matching classes to dates
  checks `c.day === dow(d) && (!c.date || c.date === d)` (customer `classesOn`, admin `onDate`, server `bookFor`).
- `sessions/{date}_{classId}`: one occurrence: counts, cap, teacher, startAt, cancelled. Created lazily.
- `bookings/{sessionId}_{uid}`: `status` booked | wait | cancelled, `paidWith` credit | monthly | free.
- `members/{uid}`: `{name, email, phone (E.164), credits, creditsExpire, unlimitedUntil, note, trialGiven}`.
- `admins/{+9725…}`: admin by phone. `owner: true` = senior admin ("ראשית"): can't be removed and is set only outside the
  site (Gilad and Shira). Admins added from the settings page are regular and removable.
- `orders/{id}`: purchases (`provider` grow | manual, `status`, `test`, `payDetails`). `products/{id}`: price list.
- `settings/studio`: name, address, cancelHours, bookDays, trialCredits, onlinePayments, teachers.
- `notifications/{id}`: triggers the waitlist SMS.

## Working on it

Local environment (emulators, never touches production):

```bash
export JAVA_HOME=~/.local/jre/Contents/Home   # the emulators need Java; install a JRE on a new machine
npx firebase emulators:start --project demo-yoga --only auth,firestore,functions
node scripts/seed.mjs --emulator --admin 0500000000   # test data; 0500000000 becomes a senior admin
npx vite --port 5173 --strictPort                     # http://localhost:5173 and /admin.html
node scripts/e2e.mjs                                  # must stay 57 passed
```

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
- **On a weak connection a Firestore listener first reports a missing document from its empty cache.** Don't read that as
  "new customer": the name popup jumped at existing members. Trust "doesn't exist" only when `!metadata.fromCache`.
  Same for the admin check: a failed read is "unknown", not "not an admin" (the admin button used to vanish).
- **Never let a form save before its saved values are in it.** On 2026-12-22 the settings form was saved while still empty on a
  slow connection: it wiped the teachers and address, set cancelHours and trialCredits to 0. It is now locked until loaded.
- **Forms save only the fields that were changed** (`changes()` in `admin.js`), and a balance edit is applied as a difference in a
  transaction, so a purchase or booking made while the form is open isn't overwritten. An emptied number is an error (`numOf`),
  not a 0. Keep this for any new form. The weekly class form still sends all its fields (last save wins between two admins).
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
- The teacher's initials on class cards were removed. A class with no teacher shows only its length.
- SMS sign-in and SMS sending: **Israel only**.
- First sign-in asks for the **full name only** (no email). Email is optional in "עדכון פרטים" in the personal area.
- Payments: Grow API plan with the in-site Growin Wallet SDK (best customer experience over cost).
- Rooms ("אולם"), add-to-calendar and the "השיעורים הבאים" filler were removed at Gilad's request. Don't bring them back unasked.
- Cancelling a **one-time** class: nobody registered → it leaves the timetable (`active: false`); someone registered → it
  stays, marked "בוטל", and entries are refunded. Members get no message when a class is cancelled, so the mark matters.
- Header subtitle: "סטודיו ליוגה בהשראת איינגר".

## Open items (update as they change)

1. **Grow sandbox**: card payment works end to end on the live site (2026-12-22, real Wallet pageCode `6c0d7eb86a18`): the
   wallet opened, Grow notified the server and the order became `paid`. **Apple Pay fails** in Safari on the Mac; the exact
   message isn't known. Our side looks right (the dev domain file is served unchanged with a 200), so ask Grow whether they
   registered lili8yoga.com for Apple Pay. Apple Pay, Bit and Google Pay charge real money even in the sandbox.
   **PayBox can't be completed in the sandbox** (Grow's docs: production only); on a phone its button opens a `test-app.link`
   address (PayBox's test app). Not a bug of ours. Test it after go-live, on a phone and on a computer (QR code).
   A Bit payment also went through (2026-12-22, order `paid`, 70 ₪).
2. **Grow production: waiting for Grow** (as of 2026-12-22). They issue the production identifiers only after a review of the
   integration and the site, "several business days" (https://developers.grow.business/reference/live-environment.md). Gilad has
   the request text for support@grow.business; check with him that it was sent. What the review needs from the site is live:
   `/terms`, footer with phone, terms and "ביטול עסקה", and the approval checkbox.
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
3. **SMS provider**: not chosen yet (only the waitlist SMS uses it; sign-in codes go through Firebase). `sms.js` supports
   InforU; Global SMS or TextMe are cheaper options that need a small adapter. The token goes to Secret Manager.
4. **Domain lili8.yoga** (bought 2026-12-21): after Grow is live, make it the main address. It must cover the Grow notify
   URL (keep `lili8yoga.com/api/paymentNotify` serving without a redirect, or give Grow the new one), Apple Pay
   verification for the new domain, Firebase Auth authorized domains, and `PUBLIC_URL`.
5. **WhatsApp** (planned with Gilad 2026-12-22, no code yet). A **new number**, not Shira's, used both in the WhatsApp
   Business app (Shira answers customers there) and through the API ("coexistence").
   - **Status: the WhatsApp Business account was opened on 2026-12-22** on a new Israeli eSIM number, 050-2405854 (in
     Gilad's phone). Earliest connection: 2026-12-29 (7 days), better 2027-01-21 (30 days). Logo: `docs/brand/`.
     Next: Telnyx's answer about coexistence for a +972 number not bought from them, and Shira's content for the messages.
   - Telnyx's own guide (https://developers.telnyx.com/docs/messaging/whatsapp/coexistence.md, read 2026-12-22) covers a number already
     active in the Business app, and numbers not bought from them are accepted. Israel isn't mentioned either way, so Gilad is asking
     them (https://telnyx.com/contact-us). Start from "Add Account" with coexistence ticked, not "Add Number"; needs admin access to a
     Meta business portfolio and app 2.24.17+. Don't deregister the number from the app.
   - **Provider: 360dialog** (Gilad says he connected everything on 2026-12-22; the API key is accepted, no templates or webhook
     yet; still to confirm: the Business app still works on the phone). Telnyx gave only a generic answer.
     Facts from docs.360dialog.com: `POST https://waba-v2.360dialog.io/messages`, header `D360-API-KEY`; templates via the Hub or
     `POST /message_templates`; webhook via `POST /v1/configs/webhook` with custom headers (use one as the secret; no signature is
     documented), answer 200 within 5 s. App messages arrive as `smb_message_echoes`. The key is shown once and a new key revokes
     the old one: it is in Secret Manager as `D360_API_KEY` (version 2 works, checked
     2026-12-22; version 1 is junk; trim the value, it ends with a newline). New numbers: 250 people a day. Open the app at
     least every 13 days and never uninstall it, or the connection drops. An empty balance returns 403 `insufficient_balance`.
     When it goes live: add 360dialog and Meta to the privacy section of `web/terms.html`, and tell customers at sign-up that
     they'll get WhatsApp messages.
   - Phase 1: automatic messages: welcome, booking confirmation with what to bring, cancellation, waitlist entry, moved in
     from the waitlist, purchase. Proposed by Claude, not confirmed: a message when the studio cancels a class.
   - Phase 2: our own Claude agent on our functions: answers questions, books and cancels by phone number under the same
     rules as the site, hands over to Shira. Not Instinct or Muse: those are customers' personal assistants.
   - Phase 3: proactive nudges to regulars who haven't booked. Marketing messages: need opt-in and opt-out.
   - Coexistence needs a Meta partner (Solution Partner or Tech Provider), so a provider is required. Leading
     candidate: Telnyx ($0.004 per message on top of Meta's fees, no monthly minimum). Fallback: 360dialog (€49 a month).
     Before choosing, get written confirmation that coexistence works for an Israeli number bought elsewhere; no page says so.
   - The number must be active in the Business app first (360dialog: at least 7 days, 30 recommended) and opened at least
     every 13 days. Don't connect it to an Instagram account, Facebook Page, Meta Business Suite inbox or Business AI, and
     don't enable marketing messages in the app, before onboarding. WhatsApp for Windows is not supported.
   - This probably replaces the SMS provider (item 3).
6. **Wrong text on the site**: the "מדיניות ביטולים" box (`renderPolicy`) says someone moved in from the waitlist gets an SMS, but
   `SMS_PROVIDER=none`, so nobody is told. Offered to Gilad: replace with "כדאי לבדוק באזור האישי" until WhatsApp works. No answer yet.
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
