# Launch gates: December 2026

The fixes and local checks for Karim's go-live checklist and fresh QA handover of 9 December 2026
(R-01 to R-07, F1 to F4, T1 to T6).

**Environment for everything below**
- Local only: `data/test.db` and throwaway scratch databases.
- Stand-ins for Monime and Gemini.
- Production build (`next build`).
- No live database, live site or real money was touched.

**Build:** commits `c1bbd76` to `9011062` on `main`, not pushed.

---

## 1. Fixes

| | What was wrong | What changed | Test | Result |
|---|---|---|---|---|
| **F1 / R-01** Withdrawal | Withdrawing before acceptance marked only the request. The quote stayed open with Accept/Decline, and the machine stayed held (SG-1053). | One transaction closes the open quotes and releases this request's live holds, travel days included. Sagora's cancel does the same. Acceptance claims the quote and request inside its own transaction, so it cannot overtake a withdrawal. The farmer sees closed quotes with no buttons and "Request withdrawn". The provider sees "Closed: the farmer withdrew the request". Migration 043 repairs rows already left behind. | `check-quotes`: "Withdrawing a request closes its quotes…" and "A withdrawal and an acceptance at the same moment" | **Passed.** Failed four checks before the fix. |
| **F2 / R-02** Unpaid bookings | The provider saw "Scheduled" and could open "Report work done" while unpaid (SG-1052). | Until the booking is confirmed (50% or full payment), the job reads "Awaiting payment" and says why. Dispatch, start and reporting are refused by the server. A Sagora job is reported only once started, so readiness and dispatch come first. Cancelled Payments rows say "Cancelled. Nothing is due." | `check-money`: "An unpaid booking is provisional"; `jobs.spec`, first test | **Passed.** Failed five checks before the fix. |
| **F3 / R-03** One fee rule | The quote headline called the provider's Le200 the total, while the breakdown said Le220. | The headline and the farmer's booking amount are fee-inclusive. The provider's form says "Your price" and what the farmer will pay. The Help and Terms wording was fixed on 10 Dec (`d76c06b`). No "first 20 jobs" logic or wording is left. | `check-money`: "One fee rule: provider 200, fee 20, farmer 220" (first job, deposit, balance, full payment, partial refund) | **Passed** |
| **F4 / R-04** Services unticked | After a validation error the boxes showed empty, while the heading and hidden fields kept the services. | React 19 resets the form after an action, and a native reset unticks the boxes. They are now put back from the one list that the heading and the submission also use. | `request-draft.spec`: "a validation error keeps every chosen service ticked…" | **Passed** |

### Must-not-wait items

| | What changed | Test | Result |
|---|---|---|---|
| **Missing operator or implement** | `sendQuote` refuses on its own: the operator must be active on the team, and the machines must do every stage (plough, drill or combine as the catalogue says). `acceptQuote` asks again. Borrowed machines count. | `check-quotes`: "The server refuses a quote whose kit, operator or lease cannot do the work" | **Passed** |
| **Leases** | A leased machine cannot be quoted, or its quote accepted, for days outside the lease. Reversed dates are refused by the library and stopped on the form step where they are typed. From 11 Dec (Joseph) a lease must have an end date; an older lease saved without one makes the machine unavailable until the date is added. | Same section: lease end at send, lease cut short before acceptance, reversed dates never stored | **Passed** |
| **Reports "Total agreed" (R-07)** | Leaves out cancelled work by the same rule as the Work by service rows, so the card equals the rows. No new wording was needed. | `check-money`: "Total agreed leaves out cancelled work…" | **Passed.** Failed before the fix. |
| **Readiness (R-06, enforcement)** | Quote validation and acceptance use the same kit rule (`quoteKitProblem`). The badge differs from quoting only while `pairing_enforced` is off: the badge asks for a confirmed pairing, the quote does not. Switching it on makes all three agree (question 1 for Karim). The harvester pairing wording is deferred, as agreed. | `check-pairing` 44/44, `check-quotes` | **Passed**, with the setting question open |

---

## 2. Release gates

| Gate | Cases run | Tests | Result |
|---|---|---|---|
| **T1 Money** | Deposit then balance; full payment; part payment not booking; duplicate receipt refused; Monime notice recorded once and only with the secret; money after the hold lapsed opens a case; cancellation refund less fee; partial refund by machine; two-person approval; amount sent must equal amount approved; 24-hour hold before payout; ledger balanced throughout | `check-money` (321/321), `check-acceptance` A09, A10, A14, `payments.spec` | **Passed locally.** A cancelled or expired Monime checkout records nothing (`online-payments.ts`), but has no dedicated test: **Not tested**. The real check needs Monime Test mode on a staging site: **Blocked**. |
| **T2 Lifecycle and capacity** | Withdrawal, also racing an acceptance; withdrawn and expired quotes; declined quote; accepted-booking cancellation and reallocation (QA-01); two quotes for one machine at the same moment; a borrowed machine racing its owner (A05); reschedule swaps holds atomically (A08); a second withdrawal never frees a later hold; missing operator or implement refused | `check-quotes` (75/75), `check-acceptance` (16/16), `check-money` "Release gate" | **Passed on SQLite.** The Postgres lock needs one run on a Neon test branch (`docs/release-runbook.md`): **Blocked on Joseph**. |
| **T3 Eligibility and access** | Tonkolili, with a planting provider, a ploughing-only provider and an unapproved one. Routing, browse and a hand-posted quote; a direct request; another provider's machine and job | `check-locations` (39/39), `requests.spec` "a request reaches only the providers covering…", `equipment.spec` "one provider cannot see or touch another provider's machines" | **Passed locally.** Karim on staging: **Blocked** (no staging site). |
| **T4 Machine lifecycle** | A blocking fault flags bookings (A13) and blocks capacity (A06); lease, travel and operator time away (A06); private work blocks machines (`jobs.spec`); lease validity at send and accept; revenue per machine net of fees and refunds, reconciling (A14); one completed job counts once in earnings | `check-acceptance`, `check-money` "Revenue per machine" and the launch journeys, `check-assets` (41/41) | **Passed** |
| **T5 Phones and weak connections** | — | — | **Not tested.** Karim and the team, on real Android phones. |
| **T6 Full regression** | Whole e2e suite and every `check-*` script on the final build | See section 3 | **Passed locally** (139/139 browser, 803 script checks). The live smoke check comes after the push. |

### Launch service journeys

`check-money`, "Launch journey: ploughing / planting / harvesting". Each runs in Tonkolili with its
own kit: tractor and plough, tractor and drill, or combine. The steps are:
1. request;
2. covering provider;
3. quote (3 days at Le400);
4. acceptance;
5. Le1,320 paid (price Le1,200 + fee Le120);
6. machines and operator assigned;
7. readiness, dispatch, start and report of the same 6.18 acres;
8. farmer confirmation;
9. payout of exactly Le1,200 with second-person approval;
10. earnings counted once.

**All three passed.**

### Disruptions: what the product does today

| Disruption | What happens | Who owns it | Farmer told? |
|---|---|---|---|
| Flooding or a delayed harvest | The provider uses Change plan. The holds move atomically, and a failed change keeps the old dates (A08). | Provider | **Yes, from this release.** A date change now emails the farmer (`jobs.spec` checks it). It did not before. |
| Breakdown | A blocking fault flags the booking (A13). The provider swaps the machine or moves the dates (the farmer is emailed either way), or records "no replacement". That opens a case for Sagora staff **and, from 11 Dec, emails the farmer** and shows on their request page. Sagora agrees a new date, or a refund. | Provider, then Sagora operations | **Yes** |
| Change of acreage (11 Dec, Joseph's rule) | **Before payment:** the farmer changes the land size on their request. Open quotes close and free their machines; an accepted but unpaid booking is undone. The providers who quoted are emailed to send a new quote, and staff are emailed, with a "New quote needed" queue. **After payment:** the farmer is told to contact Sagora. | Provider to re-quote; Sagora watches | Yes (their own change) |
| Provider misses the date (11 Dec, Joseph's rule) | On the start day, the daily run emails the farmer, who also sees it in the app: "Has the provider started?" They tap Yes. Paid work due with no start from the provider and no Yes appears in a "Work due, not started" staff queue. A coordinator rings the farmer and can record "The farmer says they have started". | Sagora operations | **Yes** |

The remaining questions are recorded for Karim in `WAITING-ON.md`. Migration 044 adds the start confirmation and the re-quote marker.

---

## 3. T6: full regression on the final build

Final run on 11 December 2026: production build of `9011062` plus the test fixes in this commit;
a fresh, migrated `data/test.db`; stand-in Monime and Gemini; live database variables cleared.

| Suite | Result |
|---|---|
| Browser tests (`npx playwright test`) | **139 of 139 passed**, nothing skipped |
| `check-money` | 321/321 |
| `check-register` | 116/116 |
| `check-packages` | 94/94 |
| `check-quotes` | 75/75 |
| `check-pairing` | 44/44 |
| `check-assets` | 41/41 |
| `check-admin` | 40/40 |
| `check-locations` | 39/39 |
| `check-notices` | 17/17 |
| `check-acceptance` | 16/16 |
| `check-sql` | Portable, no SQLite-only spellings |
| Type check (`tsc`) | Clean |

**Result: Passed locally.** Two tests had to be scoped to their own job. A job the jobs test leaves
confirmed now also sits in the payout queue, and the payments tests were clicking whichever row
came first. The restricted smoke check on live waits for the push, and is Joseph's to run.

---

## 4. Open items

| Item | Status | What unblocks it |
|---|---|---|
| T5, ordinary Android phones on weak data | Not tested | Karim and the team in Sierra Leone |
| Postgres lock, one machine and two quotes | Blocked | Joseph runs the release-runbook check on a Neon test branch |
| Monime Test mode end to end; failed or cancelled checkout | Blocked | Karim's Monime test access and a staging site |
| Karim's decisions: the fee in writing, hold length, refund scale, escrow, one real payment | Waiting | Karim |
| Pairing enforcement for launch; a land-size change after payment; deposit display | Waiting | Karim (`WAITING-ON.md`, 11 Dec) |
| Launch-day setup: scope and cap, named people, daily reconciliation, backup restore and rollback rehearsal, QA accounts kept apart | Not started | Joseph and Karim |

## 5. Migration to run before pushing

`migrations/043_withdrawn_requests_release.sql` closes quotes still open on withdrawn requests and
releases their holds (SG-1053 on production). It is idempotent, and running it twice changes
nothing. Joseph runs it on Neon before this deploys.

## 6. New screen wording to confirm

| Where | Wording |
|---|---|
| Farmer request page, withdrawn | "Request withdrawn" / "You withdrew this request. Providers can no longer see it or send you quotes." |
| Farmer quote card, withdrawn | Pill "Closed"; "You withdrew this request, so this quote is closed." |
| Provider quote status | "Closed: the farmer withdrew the request" |
| Provider job, unpaid | Status "Awaiting payment"; "The farmer has not paid yet, so this booking is not confirmed. The equipment cannot go out, and the work cannot be reported, until it is." |
| Provider Payments, cancelled row | "Agreed before it was cancelled"; "Cancelled. Nothing is due." |
| Provider quote form | Label "Your price" (was "Total price"); helper "… The farmer pays Le X, with Sagora's 10% fee added." |
| Quote refusals (server) | "The operator for this work is not an active member of the team. Choose another operator."; "{machine} is leased only until {date}, before this work ends. Choose another machine, or other dates."; "The equipment or operator on this quote can no longer do the work. Ask the provider for a new quote."; "Only a business approved by Sagora can send quotes."; "This request needs a service your coverage does not include." |
| Equipment form step | "The lease cannot end before it starts" (the server's existing wording) |
| Farmer request page, start day | "Your work is due to start today. Has the provider started on your farm?" / button "Yes, they have started" / "If they have not come, Sagora will call you." / "You confirmed the provider has started." |
| Farmer request page, breakdown | "A machine for this work has broken down and the provider has no replacement yet. Sagora will contact you to agree a new date, or a refund if you would rather not wait." |
| Farmer request details | "Change the land size" form, button "Change land size", and the confirmation "The land size is changed. The providers who had quoted have been asked for a new quote, and Sagora has been told." |
| Staff follow-ups | Queues "Work due, not started" and "New quote needed"; button "The farmer says they have started" |
| Emails | "Has {business} started work on {ref}?"; "A machine for {ref} has broken down"; "The land size changed on {ref}. Send a new quote"; to staff: "{ref}: land size changed, new quote needed" |
| Email to the farmer | Subject "The dates have changed on {ref}"; "{business} has moved the work on {ref} to {start} to {end}. Your price and terms have not changed." |
