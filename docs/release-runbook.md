# Release runbook: Karim's release gate

Written 8 December 2026, for opening paid bookings. Karim's gate has four parts, and each part below
says what proves it, where that proof runs, and who runs it. **Gate 4 moves real money, and only
people run it.** No step in this document is done by Claude.

| Gate | What it proves | Where | Status |
|---|---|---|---|
| 1 | Drafts survive a refresh or a lost connection, on a phone | Local tests, then a real phone on staging | Fixed and tested locally. Phone retest on staging still to do |
| 2 | One complete booking: request, quote, payment, dispatch, completion. The amounts agree everywhere | Local tests with a stand-in Monime, then staging | Covered locally. Staging run still to do |
| 3 | Failure cases: no double charge, no double booking, late payment goes to Ops | Local money checks and tests. Postgres-specific part on staging | Covered locally. Postgres part still to do on staging |
| 4 | Money actually settles | Production, one controlled real payment | Not started. Needs the team in Sierra Leone |

---

## Read this first: Monime test mode cannot open a checkout

Karim asked for "a Sagora staging link and one accepted test quote with Monime Test mode enabled".
Monime's test mode refuses checkout outright: *"Test mode is not supported for this endpoint:
'/v1/checkout-sessions'"* (recorded in `MONIME-CHECKLIST.md` and `src/lib/monime.ts`). So:

- A test token cannot show a farmer a working **Pay** button anywhere: not locally, not on staging,
  not in production. Sagora hides the button rather than show one that always fails.
- The online-payment path is proven instead against **a stand-in Monime**
  (`e2e/monime-stub.ts`). It behaves like Monime's checkout and webhook. The browser tests start it
  themselves.
- On staging, a payment is **recorded by staff from a receipt**, the path the whole system is built
  around. That is everything after the money arrives: booking, receipt, Ops record, payout and
  refund. Only "Monime took the money" is left, and only gate 4 can prove that.

If Monime later enables test-mode checkout for Sagora's space, point staging at the test token and
`MONIME_TESTERS` (see `src/lib/monime.ts`). Nothing else changes.

---

## Gate 1: drafts survive a refresh (Karim's two bugs)

**Fixed in** `src/components/app/draft.ts`:

- *Ploughing dropped.* The draft kept one value per field name, so with ploughing and planting both
  ticked only the last tick survived. Tick-box groups are now saved as lists.
- *Hectares became acres.* The unit dropdown already reads "acres" before anyone touches it. The
  restore skipped any field that wasn't empty, so a saved "hectares" was never put back. A dropdown
  still on its starting value now gets the saved choice back.
- *Found on the way.* A restored tick was set without React noticing, so fields that depend on the
  service (Crop) never appeared after a restore. Restores now click the box.

**Proved by** `e2e/request-draft.spec.ts`, "on a phone": 390 px, ploughing and planting with 2.5
hectares, step two, refresh. Services, area and unit all come back, and unticking also survives a
refresh.

**Still to do (Karim, on staging):** the same steps on a real phone, once with a refresh and once
with airplane mode switched on and off mid-form.

---

## Gate 2: one complete booking where every figure agrees

**Locally**, with nothing real involved:

```powershell
npm run check:money
```

```powershell
$env:DATABASE_URL=''; $env:DATABASE_URL_UNPOOLED=''; npx playwright test e2e/payments.spec.ts
```

Never run Playwright without those two variables set empty: it would otherwise reach the live database.

`e2e/payments.spec.ts` takes a farmer through paying online (stand-in Monime), Sagora checking the
payment with Monime, booking, the receipt, both sides being told, the payout needing the farmer's
confirmation and a second approver, and "the books balance after all of that".

**On staging** (Karim, once staging exists, see below). One booking, by hand, writing each figure down:

1. Farmer: make a request (2 services, hectares) on a phone.
2. Provider: quote it. Note the provider price **P**.
3. Farmer: accept. Note the total shown **T** (P plus Sagora's fee **F**).
4. Staff: record a payment of **T** from a made-up receipt reference.
5. Check that all of these agree:
   - farmer's request page: "Payment complete", "Booking confirmed", amount **T**
   - farmer's Payments: the receipt, **T**
   - provider's dashboard balance: **P**, not **T** (this was QA-02)
   - provider's Payments, the job row: Agreed **P**, Farmer has paid **P**
   - staff payments: held **T**, fee **F**
6. Provider: schedule, dispatch and mark the work done. Farmer: confirm it.
7. Staff: prepare the payout (person A), approve it (person B), mark it sent. The amount sent must be **P**.
8. Staff payments: the books balance.

---

## Gate 3: the failure cases

| Karim's case | What happens | Proved by |
|---|---|---|
| Retrying must not charge twice | The same receipt reference is refused the second time. The same Monime notice twice is recorded once. Two identical payments at the same moment: one is recorded | `check-money`: "Payments", "Release gate: … same moment". `payments.spec`: "the same receipt reference cannot be recorded twice", "Monime's notice records a payment … once" |
| Two farmers must not book the same tractor and implement | A machine is held when a quote is sent. A second quote for the same days is refused. Two quotes sent at the same moment: exactly one holds it | `check-money`: "Release gate: one machine, the same dates, two quotes sent at the same moment" |
| Payment after the slot was released | Money is recorded and held, nothing is booked, one Ops case opens, and the farmer is not asked to pay again | `check-money`: "Money arriving after the reservation lapsed goes to resolution", "Payment received, booking not confirmed". `payments.spec`: "money arriving after the machine is taken opens a case instead of overbooking" |
| Payment after the farmer cancelled (QA-01) | Recorded and held, the booking stays cancelled, one Ops case "payment_after_cancellation" | `check-money`: "QA-01 …" |

**The part only staging can prove.** Production runs on Postgres; the local checks run on SQLite,
which lets one writer in at a time. On Postgres, two transactions really do run side by side, and
before this release nothing stopped two quotes sent at the same moment from both reserving the same
tractor. `lockCapacity` (in `src/lib/db.ts`) now takes a Postgres lock around every
"is it free? then reserve it" step: sending a quote, scheduling, and booking on payment. To prove it
on staging:

```powershell
$env:DATABASE_URL='<the STAGING connection string, never production>'; npm run check:money
```

Joseph runs that, with the staging string, which never goes in chat or a commit. The checks write
their own test businesses and requests into whatever database they are given, so point them at a
throwaway Neon branch made for this run and delete the branch afterwards. Never point them at the
staging database Karim tests on, and never at production.

---

## Gate 4: one real payment (humans only)

Test mode cannot prove that money settles. Before paid bookings open to everyone:

1. **Who:** Joseph or Karim as staff, and a team member in Sierra Leone as the farmer, using their
   own mobile money.
2. **Amount:** the smallest real job the team is happy to lose. Le 10 is enough.
3. **Provider:** a real provider account belonging to the team, not a real provider's business.
4. Farmer requests → provider quotes Le 10 → farmer accepts → farmer pays **online** with mobile money.
5. Check, and write down:
   - Monime dashboard: the payment, its amount, its fee
   - Sagora staff payments: the same payment, matched to the same reference
   - the farmer's receipt in Sagora: the same amount
   - the money is in Sagora's Monime balance (or the funds account if `MONIME_FUNDS_ACCOUNT_ID` is set)
6. Then the refund path: cancel before work starts and send the refund by hand. The farmer gets
   back the provider's price; Sagora keeps the fee.
7. Then the payout path: on a second Le 10 job, complete the work and pay the provider by hand.
   Check the provider received **P**.
8. Any mismatch stops the release. Write it in `docs/qa-retest-2026-12.md`.

---

## Staging: what it needs, and who sets it up

Everything here is outside the code and needs Joseph's yes before anyone does it.

1. **A separate database.** A Neon branch of production named `staging`, or a separate Neon
   project. Never the production database.
2. **A separate deployment.** A Vercel Preview deployment from a `staging` branch, or a second
   Vercel project pointed at the same repository. Its environment:
   - `DATABASE_URL` / `DATABASE_URL_UNPOOLED`: the staging database
   - `SAGORA_ENV=staging`
   - `BETTER_AUTH_URL`: the staging address (it is also what links in emails point at)
   - Monime: leave unset (no Pay button; staff record payments), or a test token if Monime ever
     allows test checkout
   - email: a test inbox, so no real farmer is ever emailed from staging
3. **Migrate it:** `npm run db:migrate` with the staging string, run by Joseph.
4. **Seed it:** `npm run demo:accounts` against staging gives a demo farmer and an approved demo
   provider. Their passwords print once; keep them out of chat.
5. **One accepted test quote** for Karim: sign in as the demo provider, quote one of the demo
   farmer's requests, accept it as the farmer. Send Karim the link to that request.

---

## Before any of this goes live

- Migration **041** (`041_cancelled_requests_release.sql`) runs on production **before** the push.
  It repairs requests already cancelled with a live job or reservation, SG-1051 among them. Joseph runs it.
- Migration **042** (`042_analytics.sql`) runs on production **before** the push, too. It adds the
  two analytics tables and the reminder column. Without it, sign-in still works (the sign-in record
  is written in a try/catch), but the Analytics screen would fail and visits from people who accepted cookies would not be counted.
- The abandoned-registration reminder stays **off** unless `ABANDONED_REG_EMAILS=on` is set in
  Vercel. Leave it off until Joseph has read the email wording in `src/lib/analytics.ts`.
- Every push to main is a deploy and needs Joseph's yes.
