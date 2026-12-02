# Delivery report — Karim's improvement specification

Against the sixteen-part specification of 28 November 2026. Written 29 November 2026.

Every figure and behaviour below was checked against the running application or a test suite, not
against intent. Where something is not done, it says so and why.

---

## 1. What was implemented

### Machines (Parts 4 and 6)

- **Karim's implement list** added as *variants* under the kinds the register already knew: ploughs
  at 2, 3 and 4 discs; harrows at 14 and 16; trailers at 3, 5, 8–10 and 15 tons; front blade and
  multipurpose rear blade under levellers; FM World under combines. Power tiller and combine
  harvester added as kinds. Done as variants on purpose, so no pairing rule, service rule or
  already-registered machine changed meaning.
- **Attachments** are now a kind-aware tick list, grouped into what Sagora sells today and other
  implements, replacing a free-text line.
- **Two photos per machine**, dragged or chosen, shrunk in the browser before sending, with
  previews, replace and remove, and type and size checked before upload.
- **Admin review inside the application.** A reviewer opening a provider application now sees that
  provider's submitted machines in the same card as their documents and business details — photos,
  type, variant, horsepower, specifications, attachments, serial, and the provider's own reference
  — each with approve, or reject with a required reason.

### Provider onboarding (Part 5)

- **Two steps** — *About your business*, then *What you do* — with the kind of business asked
  first, because it frames the rest.
- **The business registration document is compulsory for everyone.** ID and supporting documents
  are optional. This reverses the previous rule.
- **At least one machine must be registered before the application can be sent**, through the same
  Add machine form used everywhere else.
- **Services are limited to what the machines can do**, in the form and again in the server action.

### Quotes and payment (Parts 8, 9, 10)

- **The total is calculated**, never typed: a read-only field that recalculates as the daily rate
  or the number of days changes. The server derives it independently and refuses any quote whose
  rate × days does not equal its total.
- **Fuel and Transport tick boxes** replace the free-text "what your price covers" line.
- **No duplicate service selection** — a district already covered for a service no longer offers it.
- **A terms and conditions page** at `/terms`, written from what the application does, with every
  figure read from the module that enforces it.

### Money (Parts 13 and 14)

- **A 24-hour holding period** from the farmer's confirmation, enforced where the payout is
  prepared. Each job stands alone. A dispute Sagora has adjudicated is exempt.
- **No automatic release when a farmer goes quiet.** After seven days the job goes to a staff
  queue with the farmer's phone number and the amount held.
- **The provider's payments screen** shows four figures: due now, waiting on the farmer, clearing
  (with the hour it frees), and paid so far.
- **A segregated funds account and automatic payouts**, both built and both switched off pending
  configuration — see *Monime* below.

### Interface (Parts 1, 2, 3, 7)

- Provider authentication screens carry machine photography; farmer screens carry crops.
- The redundant sign-up confirmation is gone.
- **A shared multi-step form**, taken out of Add machine so every long form behaves the same way,
  now used by Add machine itself, the provider setup and the quote form.
- **Explanatory tooltips** behind an info icon, available to any field through one prop.

---

## 2. What was modified

| Area | Change |
|---|---|
| `lib/business-documents.ts` | Registration compulsory for all; ID no longer required |
| `lib/guard.ts` | New `requireBusinessForMachines` so an owner may add a machine before approval |
| `lib/pairing.ts` | New `offerableServices` — what a business owns, as distinct from what it may quote |
| `lib/equipment.ts` | Variant and attachment columns; the provider's own reference added to review |
| `lib/quotes.ts` | `sendQuote` refuses a total that is not rate × days |
| `lib/settlement.ts` | Holding period, unanswered-completion queue, wallet figures, funds reconciliation |
| `lib/monime.ts` | Funds account, payouts, card payment disabled at checkout |
| `components/app/CheckFirst.tsx` | Ignores `data-prose-skip`, so tooltip text is not read back as a label |
| `components/auth/Field.tsx` | Optional `hint` and `onChange` |
| Sidebar, titles, buttons | "Equipment" is "My Machines" throughout |

---

## 3. What already existed and was reused

Reuse was the specification's first rule, and most of the work was extension rather than new code.

- **`Field`, `ModalShell`, `PendingButton`, `CheckFirst`, `FormNotice`, `Icon`** — every new screen
  is built from the existing components.
- **`AssetModal`** is used unchanged during onboarding. Setting up a business and adding a machine
  later are the same experience because they are the same form.
- **The double-entry ledger** was not touched. `payable:<businessId>` already meant "money Sagora
  owes this provider", which is the correct model, so the wallet work was presentation only.
- **The approval pipeline** (`prepared → approved → paid`, two people) was kept. Payout automation
  sits above it and replaces only the person making the transfer.
- **The 50% deposit rule** already existed from the handover of 11 November. Nothing was changed.
- **The farmer's request page** was already a full page, not a modal. Part 15 needed no work.
- **`BookForm`** was already three steps, and server-driven so it works with JavaScript switched
  off. It was given the shared progress bars and nothing else, because converting it to the
  browser-side pattern would have removed that.

---

## 4. Database changes and migrations

| Migration | What it does |
|---|---|
| `037_machine_variants.sql` | `equipment.variant`, `equipment.attachments` |
| `038_payout_tracking.sql` | `release.payout_id`, `payout_status`, `payout_failure` |

Both are additive with defaults; no existing row changes meaning and nothing is rewritten. No
machine's approval status was reset.

`038` deliberately does **not** add a `release.status` value: that column has a CHECK constraint
and widening it in SQLite means rebuilding the table. An approved payout carrying a `payout_id` is
one Monime has in flight, which is all the extra state needed.

**Migrations 034 to 038 still need running against the production database before deploying.**

---

## 5. Monime configuration changes

**Card payment is switched off at the checkout.** Mobile money and bank transfer remain, so the
checkout opens on mobile money. One constant to delete when cards work.

**Test mode cannot be verified, and this is Monime's restriction, not a bug.** Monime refuses to
open a checkout session for a test token at all:

> Test mode is not supported for this endpoint: '/v1/checkout-sessions'

Switching back to a test token would reproduce the broken page rather than test it. Paying by
transfer and having Sagora record it works regardless, and is the path the whole system is built
around.

**Built, inert, awaiting configuration:**

| Setting | What it is for |
|---|---|
| `MONIME_FUNDS_ACCOUNT_ID` | A Monime Financial Account holding farmers' money, apart from Sagora's own |
| `MONIME_PAYOUTS` | `on` lets an approved payout be sent by Monime instead of by hand |
| `MONIME_PAYOUT_PROVIDERS` | Bank codes, as JSON keyed by the bank name a provider types |

Monime publishes `slb001` (SLCB), `slb004` and `slb007` for banks, and `m17` (Orange Money SL) and
`m18` for mobile money. All seven Monime settings are now documented in `.env.example`, where none
of them appeared before.

---

## 6. Tests performed, and their results

### Automated

All green, each suite on its own database.

| Suite | Result |
|---|---|
| Money and settlement | 179/179 |
| Equipment register | 102/102 |
| Packages | 94/94 |
| Quotes | 49/49 |
| Pairing | 44/44 |
| Assets | 41/41 |
| Admin | 40/40 |
| Locations | 29/29 |
| Notices | 17/17 |
| Acceptance | 16/16 |
| SQL portability | passes |

Plus a clean typecheck, a clean lint (0 errors) and a green production build.

### End to end, in the browser

Run with throwaway provider, admin and farmer accounts, all since deleted.

- **Provider onboarding** — created the account, chose a business type, entered the details,
  uploaded the registration document, confirmed what was typed survived the upload, registered a
  tractor and a plough with photos, watched ploughing become offerable only once the plough
  existed, and submitted.
- **Machine approval** — the admin opened the application, inspected both machines with their
  photos and specifications, approved one and rejected the other with a reason. The provider then
  saw "Not approved by Sagora" with the reason on My Machines, and the rejected machine was not
  offered when quoting.
- **Quote** — total calculated at Le 2,250 for 750 × 3, recalculated to Le 3,000 and Le 3,200 as
  the days and rate changed, and could not be typed into. Fuel and Transport both recorded.
- **Payment, completion, disputes and multiple jobs** — covered by the money suite, including the
  holding period measured from the farmer's confirmation and one job's funds never unlocking
  another's.
- **Layouts** — every changed screen at 375px and 768px. No horizontal overflow anywhere.

### Defects found and fixed during this work

1. **Machines could not be saved during setup at all.** Add machine went through the ordinary
   workspace guard, which sends an unapproved provider back to setup, so the form appeared to work
   and silently saved nothing. Found by walking the flow, not by any test. Fixed, and a regression
   check added.
2. **Tooltip text was being read back as part of field labels** in the "check first" confirmation
   panel.
3. **Both setup steps showed at once** — a CSS rule overrode the `hidden` attribute.
4. **`/provider/equipment` crashed** whenever a second approved business existed. Pre-existing,
   unrelated to this specification.
5. **Tooltips ran off the right edge** of a 375px screen.

---

## 7. Unresolved issues and limitations

- **Monime payouts cannot be switched on yet.** Two things are missing: the bank codes above need
  mapping to the bank names providers actually type, and mobile money payouts need the *network*
  recorded against a provider's payout details — Sagora asks only for the number today, and
  guessing the network from a phone prefix would be a guess about where somebody's money goes.
- **Whether a test token can create a payout is undocumented.** Checkout refuses one; payouts are
  untested. A small authorised live send should settle it before `MONIME_PAYOUTS=on`.
- **Where the money sits between payment and payout is an account arrangement, not software.**
  Sagora records what has been received against each job and releases it on the stated rules. The
  terms page says exactly that and names the question as outstanding, rather than claiming escrow.
- **Partial payment state labels were not audited** against the specification's list. The deposit
  rule and the recording of part and full payments already existed and work; the wording of the
  states was left alone at your instruction.
- **A role and permission sweep** across all three apps has not been done. Everything touched in
  this work is guarded, and the staff photo routes are staff-only, but the sweep itself is owed.
- **Two suites fail against the development database**, not because of any code fault: both assert
  the ledger is untouched, and `data/sagora.db` holds a QA payment fixture. Against a clean
  database both pass.

---

## 8. Decisions

### Confirmed by Karim, 29 November 2026

1. **Readiness versus ownership — keep the split.** A service can be *offered* when a provider owns
   the machines for it; it can be *quoted* only once Sagora has approved those machines and the
   pairing is recorded. They had to be separated: during setup nothing is approved yet, so the
   stricter rule would have meant no provider could ever finish applying.
2. **A rejected machine does not hold up the application.** The business can be approved while one
   of its machines is sent back; the provider corrects that machine and resends it on its own.
3. **Mobile money networks are Orange Money and Afrimoney**, the two Monime can address. Built.
4. **A payout is per job, not per provider.** A provider owed for three jobs has three releases,
   each prepared and approved on its own against the job that earned it. Grouping them into one
   transfer was considered and rejected: the reference on a transfer should name the work it
   pays for, and a provider querying one job should not have to unpick a lump sum. Their own
   withdrawal request still shows one balance across everything.
5. **What was sent must equal what was approved.** Recording a payout as sent now asks for the
   amount that actually left, read off the receipt, and refuses if it is not the approved figure.
   Paying by hand was the one place a typed number went unchecked.

### Still open, and not software questions

6. **Escrow.** Sagora records what has been received against each job and releases it on the stated
   rules. Where the balance sits in between, and under whose protection, is an arrangement between
   Sagora and its payment provider. It needs an answer before launch. The terms page names it as
   outstanding rather than claiming something the software cannot assert.
7. **Cancellation after paying — decided by Joseph, 2 December 2026.** Until the work starts, the
   farmer can cancel from their request and gets back everything they paid except Sagora's service
   fee; the refund is prepared for two people to approve. After the work starts, or when a provider
   cancels, Sagora's staff settle it using the provider's stated terms. The terms page says so.
