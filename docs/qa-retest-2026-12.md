# QA retest record: December 2026

Covers Karim's handover of 8 December 2026 (QA-01 to QA-07), his two draft bugs, and the provider
sign-up sweep. Each item lists what was wrong, what changed, how it was checked here, and what
Karim should retest. **"Checked here" means on a local test database, never the live site.** The
live retest is Karim's.

Two automated suites cover this work:

- `npm run check:money` runs the money rules on a throwaway database: **253 of 253 pass**.
- The browser tests (`e2e/`) run on `data/test.db` with a stand-in Monime. Their result is at the
  end of this record.

---

## Provider sign-up sweep (desktop, 390 px, 320 px)

| Found | Fixed |
|---|---|
| Staff sign-in: the code is 6 digits, but phones showed 7 boxes, so the code could never be completed | Box count now comes from the code length (`OTP_LENGTH_PUBLIC`), so both are 6. **This differs from the design, which draws 7 boxes.** Joseph or the designer should update the design to 6. |
| Selects in setup, payout details, scheduling and staff invite lost the chosen value after a refused submit | The selects keep their value (React 19 form reset). |
| Hint buttons had the same accessible name as their fields, so screen readers read the label twice | Hint buttons are named "Help: …". |
| A closed hint bubble still took up width and pushed 320 px pages sideways | A closed bubble takes up no space. |
| Add machine, step 1 let a provider continue with a required spec empty, then failed at the end | Step 1 checks the required specs before moving on. |

Test: `e2e/provider-journey.spec.ts` at 390 px and 320 px: sign-up, setup, a harvester, payout,
submit, a staff code at 320 px, machine and business approval, then the dashboard. Every screen is
checked for sideways scrolling.

## Karim's draft bugs (request form, after a refresh)

| Bug | Cause | Fix |
|---|---|---|
| Ploughing and planting chosen, refresh: ploughing disappears | Two causes. The draft stored one value per field name, so only the last tick box was kept. And on restore, the service picker built each new list from the list as it was last drawn, so two quick ticks kept only the second | Tick-box groups are saved as a list, and the picker now updates from the current list (`BookForm.tsx`, `ServicePicker`) |
| 2.5 hectares, refresh: the unit goes back to acres | A select's saved value was overwritten by its default as the form loaded | A select is saved only when changed from its default, and restored only while it is still on the default |

Test: `e2e/request-draft.spec.ts`, "on a phone" (390 px): ploughing and planting with 2.5 hectares,
go to step 2, refresh. The services, area, unit and step all come back. Unticking also survives a
refresh.

**Karim retest:** on a phone, with the network switched off and on again between steps.

---

## QA-01 (P1): cancellation must remove the payment demand and release capacity

| Criterion | Change | Checked here |
|---|---|---|
| 01-01 No amount shown as payable | Request page: "This booking was cancelled, so nothing more is due.", a Cancelled label, and no pay buttons. Farmer Payments leaves cancelled bookings out of Still to pay. | e2e plus code review |
| 01-02 The payment endpoint refuses a cancelled booking | `startCheckout` refuses a cancelled request or job and creates no session | `check:money` "QA-01" |
| 01-03 Holds released, and the Schedule stops blocking | Cancelling (by farmer, staff or dispute refund) releases every hold for the work. The Schedule lists only live holds and jobs, so the entry disappears. | `check:money` |
| 01-04 History kept, nothing doubled | The job is set to cancelled, not deleted. A repeat cancel releases nothing twice. | `check:money` |
| 01-05 A late or duplicate payment does not revive it | A payment arriving for a cancelled booking is recorded and opens exactly one "payment after cancellation" case for Ops. The booking stays cancelled. | `check:money` |

**Existing data:** `migrations/041_cancelled_requests_release.sql` repairs bookings cancelled before
this fix, including SG-1051. **Joseph runs it on production before the push.**

**Karim retest:** SG-1051 and a fresh direct request. Cancel it unpaid, reload as both farmer and
provider, open an old payment link, then check the machine's Schedule.

## QA-02 (P1): provider balances must exclude Sagora's fee

| Criterion | Change | Checked here |
|---|---|---|
| 02-01 Le4.00 to the provider, Le0.40 fee separate | Wallet and earnings count the provider's share of each payment (net of the fee), not what the farmer paid | `check:money` "QA-02" (the SG-1049 figures) |
| 02-02 Each job counted once | Cancelled jobs are left out of held and maturing amounts | `check:money` |
| 02-03 Adjustments applied once | Unchanged ledger rules. The duplicate-receipt test still passes. | `check:money` |

**Karim retest:** SG-1049. The dashboard, Payments and the job row should all show Le4.00.

## QA-03 (P2): date-based availability must match the schedule

"Free on" now reads the same schedule the capacity check writes. A machine with a booking on the
chosen date is hidden. Changing the Availability filter keeps the "Free on" date.

Test: `e2e/provider-journey.spec.ts`, "QA-03". It puts a confirmed booking on a machine 10 days
ahead, filters on that date (0 machines), then changes Availability (the date is kept, still 0).

03-04 (sending a quote rechecks capacity whatever the filter showed) is covered by the release-gate
concurrency test under QA-04.

**Karim retest:** a machine booked 14 to 17 December. It should be hidden on each of those days,
and shown on the 13th and the 18th.

## QA-04 (P2): validate quotes before the final review

| Criterion | Change |
|---|---|
| 04-01 A zero rate or a past date stops on step 1 | Step 1 refuses a rate of zero or less ("Enter a rate above zero."), days below 1, and a start date before today ("Choose a start date from today on."). Each stage of a package is checked too. The server repeats every check. |
| 04-04 Two simultaneous quotes on the same machine | New `check:money` section "Release gate: one machine, the same dates, two quotes sent at the same moment": exactly one hold, one agreement and one job, and the same receipt sent twice is recorded once. On Postgres, a transaction lock (`lockCapacity`) serialises capacity checks. **This lock has only been tested on SQLite.** The runbook has Joseph run the same check against a throwaway Neon branch. |

Test: `e2e/quotes.spec.ts`, "a quote is validated, then sent".

## QA-05 (P3): booking, routing and machine-readiness labels

| Criterion | Change |
|---|---|
| 05-01 | An accepted but unpaid booking reads **Awaiting payment** on My requests, Home and My bookings |
| 05-02 | A direct request names its recipient: "Sent only to …", and "… has not responded yet. Only they can see this request." |
| 05-03 | A self-propelled machine (such as a combine) is no longer told it needs a tractor or implement |
| 05-04 | The farmer's total (price plus fee) is shown the same way on the booking, Payments and the tracking page |

## QA-06 (P3): a mobile dialog close control

Every dialog now has a **Close window** button (44 × 44 px) that stays at the top while the dialog
scrolls. Escape still closes. The label was chosen here, because the design has no close button:
**Joseph or the designer should confirm the wording and the icon.**

Test: `e2e/provider-journey.spec.ts`, "QA-06", at 320 and 390 px. The button is in view without
scrolling, closes the dialog, and Escape closes it with focus back on the opening button.
Screenshots: `e2e/screens/journey/7-close-320.png` and `7-close-390.png`.

**Karim retest:** on a real phone (06-02 asks for that as well).

## QA-07 (P3): remove internal instructions from provider forms

The Power needed hint now reads exactly as the handover proposed. Other implement hints were checked
and none mention the handover.

---

## Found while rerunning the tests: providers could not suggest a visit day

Since 25 November (commit 7ccd269), the provider's day check for a farm visit had lost its
backslashes (`/^d{4}-d{2}-d{2}$/` instead of `/^\d{4}-\d{2}-\d{2}$/`). Every day a provider
suggested was refused with "Choose a day for the visit." Farmers could still suggest a day, and
providers could accept it, so the visit could be agreed only from the farmer's side. Both checks
(day and time) are fixed in `provider/(app)/requests/quote-actions.ts`.

Test: `e2e/use-cases.spec.ts`, the inspection test: the farmer suggests 10:00, the provider
suggests 14:30, the farmer accepts it.

**Karim retest:** as a provider, suggest a visit day on a request that needs an inspection.

---

## Karim's fresh QA of 9 December (R-01 to R-07)

The full record, with tests and results for each item, is in `docs/launch-gates-2026-12.md`.

| | Finding | Fixed | Karim retest |
|---|---|---|---|
| R-01 (P1) | Withdrawal left the quote open and the machine held | Yes, plus migration 043 for SG-1053 | Withdraw a request with a live quote. The quote shows Closed with no buttons. Quote the same machine for the same dates at once. |
| R-02 | Unpaid booking looked confirmed to the provider | Yes | Accept without paying. The provider sees "Awaiting payment", with no dispatch and no "Report work done". |
| R-03 | Quote headline showed the provider price as the total | Yes (Help and Terms on 10 Dec) | A Le200 quote reads Le220 at the top, with Le200 + Le20 below. |
| R-04 | Services unticked after an error | Yes | Ploughing + Harvesting, skip land access, Continue. Both stay ticked. |
| R-05 | Conflicts only at the final review | Server side only: a missing operator, implement or lease is refused on the server. The earlier on-screen warning is deferred, as agreed. | — |
| R-06 | Harvester pairing wording against readiness | Enforcement unified; the wording is deferred, as agreed | Depends on the pairing setting (`WAITING-ON.md`, 11 Dec) |
| R-07 | "Total agreed" included cancelled work | Yes: the card now equals the Work by service rows | Cancel an accepted booking. Total agreed drops by its price. |

---

## Browser test results

Full run on 8 December 2026: a fresh, migrated `data/test.db`, the production build, and stand-ins
for Monime and Gemini. No live database was touched.

| | Count |
|---|---|
| Passed | **128** |
| Failed | 1 (`equipment.spec.ts`, "a machine is validated, then added") |
| Did not run | 7 (the rest of `equipment.spec.ts`, which runs in order and stops at the failure) |

**Why equipment.spec is left failing:** it was written for the single equipment register that
Phase 3 (`docs/machines-and-equipment-design.md`) proposes to split into machines and equipment.
It will be rewritten once Joseph approves that design, so nothing is spent on it twice. Machine
behaviour is still covered elsewhere: by `provider-journey.spec.ts` (add, approve and filter a
machine, QA-03) and by `jobs.spec.ts` (commitments, clashes, faults).

`npm run check:money`: **253 of 253 pass**.

Many older browser tests had to be updated because the product had moved on since they were
written. They now match:

- the three-step quote form;
- the three operating districts;
- jobs that arrive already scheduled;
- amounts that include the fee;
- the inspection controls;
- the 24-hour hold before a payout;
- the payout amount typed from the receipt;
- the "Faults and repairs" tab;
- a fault flag that must be resolved before dispatch.

Two of the failures were real faults in the product, not test drift: the QA-03 date comparison
and the provider's visit-day check (above). Both are fixed.
