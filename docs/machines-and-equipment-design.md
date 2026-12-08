# Machines and equipment: two lists, one register

**Approved by Joseph and built, 8 December 2026.** See "As built" at the end.

Joseph asked for providers to register **machines** (tractor, combine harvester and the like)
separately from **equipment** (the implements and attachments that go on them). Karim said the same
on 29 November: *"tractors, harvesters are like the machines, so every other thing is an equipment."*

## Where things stand

The data already knows the difference. Every registered item has a `kind`, and
`src/lib/catalogue.ts` already sorts each kind into a family: tractor, power tiller, harvester,
transplanter, rice seeder, thresher, grain cleaner, hydrotiller, or **implement or attachment (no
engine of its own)**. `familyOf(kind)` answers it for any item. `MACHINES.md` explains where that
list came from.

What doesn't separate them is the screens:

- one **Add machine** form, where "Implement or attachment" is just one answer to
  "What machine is it?"
- one list on the provider's **Equipment** page, with tractors and ploughs side by side
- one **Your machines** block on setup step two

## The proposal

**No database migration.** Whether an item is a machine or equipment is already decided by its kind,
and the kind cannot be changed after registering. A separate `category` column would be a second copy
of a fact the catalogue already holds, and two copies can drift apart. The split is in the screens only:

| Where | Now | Proposed |
|---|---|---|
| Provider workspace page | **Equipment**, one list | **Machines & equipment**, two tabs: **Machines** and **Equipment** |
| Add button | **Add machine** for both | **Add machine** on the Machines tab; **Add equipment** on the Equipment tab |
| Add machine form, step 1 | "What machine is it?" includes "Implement or attachment" | Machines only: tractor, power tiller, harvester, transplanter, seeder, thresher, grain cleaner, hydrotiller |
| Add equipment form, step 1 | (none) | "What equipment is it?" with the implement list grouped as it reads to a farmer: soil (ploughs, harrows, cultivators, rotavator, subsoiler, ridger, levelling blade, puddler), planting (seed drill, row planter), care (spreader, sprayer, weeder, slasher), harvest and after (baler), moving things (trailer, loader, auger) |
| Add equipment, step 2 | | **"Which machines can pull or carry it?"**, ticking the provider's own machines. This is the pairing that is asked for today after the fact, asked at the moment the provider knows it |
| Setup step two | **Your machines** | **Your machines** (at least one, required as now), then **Your equipment** (optional), each with its own add button |
| Quote form | one list of everything | machines first, then "with which equipment", offered only from what fits the chosen machine |
| Staff review | one queue | unchanged, but each card says "Machine" or "Equipment" |
| Farmer screens | | unchanged: farmers see the service, never the register |

**What stays exactly as it is:** service readiness and pairing rules, holds and the clash check,
reviews, photos, faults, downtime, the schedule and the "Free on" filter. All of these work on items
whatever list they're shown in.

**Something else (the catch-all):** stays on the Machines tab, as now, so nothing already registered
disappears.

## What it costs

- About two days: the tab split and filter, the Add equipment form (it reuses the Add machine
  steps), setup step two, and the quote form's two lists.
- Tests: `e2e/equipment.spec.ts` is rewritten as part of this. It still drives the old
  single-list register and is listed as stale in the sign-up sweep report.
- No migration, so nothing to run on production and no risk to existing records.

## Wording to agree before building

The design file is the source of truth for screen text. Before any of this is built, Joseph (or
the designer) confirms:

1. The page name: "Machines & equipment", or keep "Equipment" with two tabs?
2. The tab names: "Machines" / "Equipment"?
3. The second button: "Add equipment"?
4. Is the step 2 question, "Which machines can pull or carry it?", wanted at registration, or left
   to the existing pairing screen?

## The question for Joseph

**Build it this way, with no migration?** If yes, it is built as its own commit, after this release.

## As built (8 December 2026)

Joseph approved the design. Built as proposed, with no migration. Where the wording questions
above were answered:

1. **Page name: kept as "My Machines".** That is the name Joseph chose on 25 November, and the
   menu, the crumb and the page title all use it. This note's "Now: Equipment" column was out of
   date. The two tabs sit inside the page. Renaming the page is a one-line change if wanted.
2. **Tabs: "Machines" and "Equipment".** `?list=equipment` opens the second tab.
3. **Second button: "Add equipment".**
4. **"Which machines can pull or carry it?" is asked when adding equipment.** Each machine
   ticked is recorded as a pairing that needs checking, for each service the equipment is
   registered for. It is never recorded as compatible, and no decider is named: the existing
   pairing screen is still where it is judged.

Also in this change:

- Setup step two has **Your machines** and then **Your equipment** (optional). The application
  needs at least one machine; equipment alone no longer counts.
- The quote form lists machines first, then **With which equipment**. That list offers only
  equipment that can be hitched to a machine that has been ticked.
- Staff review cards start with "Machine" or "Equipment".

**Copy written here without a design**, for Joseph or the designer to confirm:

- the empty Equipment tab;
- the setup equipment helper;
- the pairing helper lines;
- "Choose a machine first…" in the quote form.

Code: `categoryOf`, `MACHINE_ONLY_FAMILIES` and `equipmentGroups` in `src/lib/catalogue.ts`;
`proposePairings` in `src/lib/pairing.ts`. Test: `e2e/equipment.spec.ts`.
