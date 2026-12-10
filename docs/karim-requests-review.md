# Sagora: review of requests since the original brief

Prepared 10 December 2026. This compares the original brief with every request and QA document
since, and lists three things:

1. what has been asked more than once;
2. what contradicts an earlier request;
3. what is outside the original brief.

Nothing here is a refusal. It is meant to help agree one list, so the launch work stops moving.

## Sources, in date order

| Code | Source | Date |
|---|---|---|
| **B** | *Sagora design and development brief: Version 2 delivery scope and acceptance* | 9 Oct |
| **C** | Requests passed on by Joseph in chat: chiefdom, planting, WhatsApp, tracking code, voice requests | 30 Oct to 7 Nov |
| **UC** | *Sagora V2 developer use cases*, UC01 to UC16 | 3 Nov |
| **A11** | Karim's answers: 50% deposit, Monime's fee taken from Sagora's 10%, documents kept 6 months | 11 Nov |
| **W22** | Walkthrough call | 22 Nov |
| **H23** | Handover | 23 Nov |
| **S28** | Sixteen-part improvement specification | 28 Nov |
| **D29** | Karim's five decisions | 29 Nov |
| **M2** | Message on how money reaches providers, and cancellation | 2 Dec |
| **QA8** | QA handover (QA-01 to QA-07), the draft bugs and the release gate. Also the same day's requests: provider sign-up sweep, machines and equipment split, SEO/AEO, cookie banner, analytics | 8 Dec |
| **R9** | Fresh QA review (R-01 to R-07) | 9 Dec |
| **G9** | Go-live checklist (F1 to F4, T1 to T6) | 9 Dec |
| **WA9** | WhatsApp: four priority fixes, "Must Pass Before Launch" 1 to 9, and the launch gate | 9 Dec |

W22, H23 and S28 are cited from the build records written when they arrived, not from the original
documents.

---

## 1. Asked more than once

Most of this is the same acceptance test restated in each new document. Many of these items are
already built and covered by automated tests. They keep coming back because a **live** test
needs a payment sandbox, a second provider and test fixtures. Neither side has set those up yet.

| # | Requirement | Where it was asked | Times |
|---|---|---|---|
| 1.1 | **No double booking.** Two farmers on the same tractor; two tractors sharing a plough; two jobs sharing an operator | B §6, §8, §10 · UC05 · UC09 · H23 · QA8 (04-04, release gate 3) · G9 T2 · WA9 3 | 8 |
| 1.2 | **A retry or repeated payment notice never charges, books or pays twice** | B §6, §10 · UC10 · UC16 · QA8 (01-04, 01-05, 02-03, gate 3) · G9 T1, T5 · WA9 4, 8 | 8 |
| 1.3 | **Payment after the hold lapsed gives "Payment received, booking not confirmed" and one case for Ops** | B §3, §6, §10 · UC09 · QA8 (01-05, gate 3) · R9 R01-04 · G9 T1 | 6 |
| 1.4 | **Fees and totals consistent everywhere:** provider price, Sagora fee and farmer total | UC10 · H23 (the 2,000 / 200 / 2,200 example) · QA8 (QA-02, 05-04) · R9 R-03 · G9 F3 · WA9 fix 3 | 6 |
| 1.5 | **Cancelling releases everything** and nothing stays payable | M2 · QA8 QA-01 · R9 R-01, R-02 · G9 F1, F2 · WA9 fix 1, fix 2, check 5 | 5 |
| 1.6 | **The form keeps what the farmer entered** after a refresh or a validation error | UC06 · UC16 · QA8 (draft bugs) · R9 R-04 · G9 F4 · WA9 fix 4 | 5 |
| 1.7 | **The right provider gets the right request** (service, district, approval) | B §3, §10 · UC04 · QA8 ("additional tests") · R9 · G9 T3 · WA9 2 | 6 |
| 1.8 | **Provider A can never see Provider B** | B §4, §10 · UC15 · QA8 · G9 T3 · WA9 7 | 5 |
| 1.9 | **Ordinary Android phone and weak connection** | B §10 · UC16 · QA8 (06-02, definition of done, gate 1) · G9 T5 · WA9 8 | 5 |
| 1.10 | **One complete paid journey** from request to settlement | B §11 (stages 4 and 5) · QA8 gate 2 · G9 T1 · WA9 1 | 4 |
| 1.11 | **Breakdowns, rain, partial work and rescheduling** | B §3, §8 · UC13 · WA9 6 | 3 |
| 1.12 | **Machine history shows earned revenue less refunds** | QA8 (equipment registry) · R9 R07-02 · G9 T4 · WA9 9 | 4 |
| 1.13 | **Clear status wording,** e.g. "Awaiting payment", never a vague "Pending" | B §7 · QA8 05-01 · R9 R-02 · G9 F2 · WA9 fix 2 | 4 |
| 1.14 | **OTP expiry and reuse, password recovery, email in Junk** | B §4, §5 · UC01 · UC15 · WA9 7 | 4 |
| 1.15 | **Named owners, monitoring, backup and rollback** | B §9, §10 · G9 (launch-day checklist) · WA9 9 | 3 |
| 1.16 | **A harvester shouldn't be told it needs a tractor pairing** | QA8 05-03 · R9 R-06 · G9 R-06 | 3 |

**Three versions of one list on 9 December.** The fresh QA review and the go-live checklist share
most of their text: the go-live checklist's second half repeats the fresh QA review. The WhatsApp
messages then restate both in a third numbering. That gives four parallel schemes for one launch:

- R-01 to R-07;
- F1 to F4;
- T1 to T6;
- "Must Pass" 1 to 9.

One numbering would make it much easier to report back.

**Policy questions asked again but never answered.** Several "do this" items come back because
the rule behind them hasn't been decided:

- **Where money sits between payment and payout** (escrow, custody): QA8, D29, G9.
- **How long a hold lasts** before the farmer pays: UC09, then 24 Nov, QA8 and G9.
- **The cancellation and refund scale:** UC11, D29, QA8 and G9. Joseph set an interim rule on
  2 Dec: a farmer who cancels before work starts gets back everything except Sagora's fee.
- **Who pays the fee, and is there a free period?** See 2.1.

---

## 2. Contradictions

| # | Earlier | Later | Comment |
|---|---|---|---|
| 2.1 | **B §11:** a 10% fee taken from what the provider is paid; "no farmer surcharge"; no fee for the first 20 jobs | **H23:** the 10% is *added* to the farmer's total; the provider keeps their full price. **A11:** Monime's fee comes out of Sagora's 10%. **R9 R-03 / G9 F3:** "Agree who pays the fee, any introductory free period" | The build follows H23. Two screens still carry the old rule: the provider **Help** page ("after your first 20 paid jobs") and one line of the **Terms** ("less Sagora's fee"). That was our miss, not Karim's. Both lines were corrected and went live on 10 December. The rule itself is H23, so it needs Karim to confirm it once more, in writing, and say no more about it. |
| 2.2 | **W22 (call):** a machine stays free while a quote is open | **H23:** the machine is held from the moment the quote is sent | Rebuilt on 23 Nov to follow H23. It is why R-01 (a withdrawn request keeps its hold) exists at all. |
| 2.3 | **B §8:** "Unify machine and attachment views." A unified screen doesn't need merged tables | **QA8 (8 Dec):** register machines and equipment separately | Built on 8 Dec as two lists on one page. |
| 2.4 | **B and UC:** the page is "**Equipment**"; UC asks to "use Equipment consistently" | **S28:** "**My Machines**" throughout. **QA8:** the "Machines" and "Equipment" tabs | The page's name has changed twice. |
| 2.5 | **UC02:** require the authorised person's **ID** and registration documents, with a staff-approved alternative for owners with no company certificate | **S28:** registration documents required for **everyone**, and ID **not** required | Each half of UC02 is reversed. |
| 2.6 | **UC10:** show a separate **processing charge** to the farmer | **A11:** Monime's fee comes out of Sagora's 10%, with no separate charge | Built per A11. |
| 2.7 | **QA8 (8 Dec):** make Sagora appear for any agricultural search in Sierra Leone **and West Africa** | **G9 (9 Dec):** "National promotion … outside this release." **WA9:** "National visibility can wait" | One day apart. The SEO work is already built, so this only affects what comes next. |
| 2.8 | **QA8 (8 Dec):** an admin analytics tab (visitors, devices, screens, time per screen, drop-off, graphs) and emails to people who abandon registration | **G9 (9 Dec):** "advanced analytics … outside the launch sprint"; "not a request for a new operations dashboard." **B §7:** "avoid … decorative charts" | The analytics tab is built. The abandoned-registration email isn't. |
| 2.9 | **QA8 gate 4:** run one real mobile-money payment before paid bookings open | **G9 / WA9:** "any small live payment needs separate authorisation" | It's unclear whether a real payment is required for launch or optional. |
| 2.10 | **QA8:** "The next thing I need is a **staging link** … with Monime Test mode." **B §10 / G9:** no real customers or production as test data; "no fake inventory may become available to real farmers" | **R9 / G9 / WA9:** both 9 Dec reviews were run on **live production**, creating SG-1052 and SG-1053, and Karim signed up as a provider on live to try scenarios | Testing on live conflicts with his own isolation rule. A staging site with Monime Test keys would settle this; it needs Karim's Monime test access. |
| 2.11 | **R9:** R-05, R-06 and R-07 must be corrected **before release sign-off** (P2) | **G9, same day:** they can **follow launch** under conditions | G9 says it takes precedence. Fine, but the two documents disagree. |
| 2.12 | **R9:** QA-01 cancellation is **"Pass: tested path"** | **WA9 5:** cancellation and fee discrepancies "still need fresh verification" | Is QA-01 closed or not? |
| 2.13 | **B §1, §5:** SMS and OTP are one of four headline outcomes, proven on Orange and Africell handsets before sign-off | **Late Oct:** SMS dropped for now, and email used instead | A scope reduction Karim agreed. Worth stating in the launch scope so nobody tests SMS. |
| 2.14 | **B:** the first services are ploughing and **harvesting**; new service categories are out of scope | **C (6 Nov):** add **planting**. **WA9 1:** test ploughing, **planting** and harvesting as launch services | Each launch service needs its own full journey test. That makes planting part of the launch effort. |

---

## 3. Outside the original brief

The brief lists what it excludes:

- native apps;
- **AI**;
- **new service categories**;
- a full accounting system;
- a broad inventory system;
- a **general rebuild of the public website**.

It moves maintenance, **documents** and spreadsheet import to after the first equipment release.
It also puts "useful reporting" in the "Next" horizon (allow for later), not V2.

| # | Request | Source | Against the brief | Status |
|---|---|---|---|---|
| 3.1 | **Voice-note requests with AI transcription** (Krio and English) | C, 7 Nov | "AI … outside the first delivery" | Built |
| 3.2 | **Planting as a third service** | C, 6 Nov; WA9 1 | "New service categories … outside the first delivery" | Built; now a launch requirement |
| 3.3 | **SEO and AEO** for national and West African search, plus Search Console and Bing | QA8 | "A general rebuild of the public website is not part of this assignment" | Built |
| 3.4 | **Cookie consent banner** | QA8 | Not in the brief | Built |
| 3.5 | **Admin analytics tab** (visitors, devices, screen time, drop-off, graphs); emails for abandoned registration | QA8 | Not in the brief; B §7 "avoid decorative charts"; G9 excludes advanced analytics | Tab built; emails not built |
| 3.6 | **Machines and equipment registered separately** | QA8 | B §8 asks for one unified view | Built |
| 3.7 | **ID and registration documents at sign-up**, with a retention purge | UC02, S28 | Documents were planned for after the first equipment release, and only once the evidence was agreed | Built |
| 3.8 | **Reports and coordinator queues** (UC14: requests, bookings, fees, repeat customers) | UC14 | "Useful reporting" is in the "Next" horizon | Built |
| 3.9 | **Revenue per machine**, earnings split between machines on one job | QA8, R9, G9, WA9 9 | Equipment history in B §8 covers jobs, inspections, faults and repairs, not revenue. Leans towards accounting | Built; reconciliation not yet proven live |
| 3.10 | **Asset-owner viewer** (a donor or lessor sees how one machine is used) | H23 | "Institutional/programme workflows" are "Longer term: validate first" | Data built; no screen |
| 3.11 | **Packages split across several providers** | 24 Nov handover | Not in the brief | Decision pending |

---

## What would help most now

1. **One numbered list for launch.** G9 already says F1 to F4, then T1 to T6, with "no scope
   creep". Agreeing that the WhatsApp list and R-01 to R-07 fold into it would end the parallel
   numbering.
2. **Answers to the five policy questions,** given once and in writing:
   - the fee: confirm H23 (farmer pays 10% on top, no free period);
   - how long a hold lasts;
   - the cancellation and refund scale;
   - where money sits between payment and payout (escrow, custody);
   - whether one real payment is required before launch.
3. **A staging site with Monime Test mode,** so no more testing happens on live. This needs Karim's
   Monime test access.
4. **Freeze new features** (items 3.x and anything like them) until the managed Tonkolili launch
   has passed. That is what G9 asks for.
