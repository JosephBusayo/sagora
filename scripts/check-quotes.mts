/**
 * The quoting and inspection rules agreed with Karim on 22 Nov 2026, checked without a browser.
 * Run against a throwaway database:
 *   DATABASE_PATH=../tmp/check.db npm run db:migrate && DATABASE_PATH=../tmp/check.db npm run check:quotes
 *
 * These are rules that decide who gets a machine and whose money is taken, so they get a test
 * that does not depend on any screen: equipment is free while a quote is open and locked once one
 * is accepted, overlapping days cannot both win, a quote dies after 48 hours, and a farm that
 * needs a visit cannot be priced until the visit is done.
 */
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import * as requests from "../src/lib/requests";
import * as quotes from "../src/lib/quotes";
import * as jobs from "../src/lib/jobs";
import * as equipment from "../src/lib/equipment";

/**
 * Registers a machine and has Sagora approve it.
 *
 * Since migration 035 a newly registered machine waits for approval before it can be put on any
 * work. That gate has its own checks in check-register.mts; everything here is about what happens
 * once a machine is accepted, so these go through the review rather than around it.
 */
const addApproved = async (
  businessId: string, actorId: string, input: Parameters<typeof equipment.addAsset>[2],
) => {
  const a = await equipment.addAsset(businessId, actorId, input);
  await equipment.reviewEquipment("suite-reviewer", a.id, "approved", "");
  return (await equipment.getAsset(businessId, a.id))!;
};

import * as holds from "../src/lib/holds";
import { operator, provider as providerFixture, quoteInput } from "./fixtures.mjs";
import * as inspections from "../src/lib/inspections";

const fails: string[] = [];
let n = 0;
const ok = (what: string, cond: boolean) => {
  n++;
  console.log(`  ${cond ? "ok  " : "FAIL"} ${what}`);
  if (!cond) fails.push(what);
};

const now = new Date().toISOString();
const inDays = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

async function user(name: string, role = "farmer") {
  const id = randomUUID();
  await db.run(`INSERT INTO "user" (id, name, email, "emailVerified", role, "createdAt", "updatedAt") VALUES (?,?,?,?,?,?,?)`,
    id, name, `${id}@example.test`, true, role, now, now);
  return id;
}
async function business(ownerId: string, name: string) {
  const id = randomUUID();
  await db.run(`INSERT INTO provider_business (id, user_id, name, phone, email, district, town, operating_districts, services, status, created_at, updated_at)
     VALUES (?,?,?,'76000000',?,'Bo','Testville','["Bo"]','["ploughing"]','approved',?,?)`, id, ownerId, name, `${id}@example.test`, now, now);
  return id;
}
async function request(farmer: string, label: string) {
  return requests.createRequest(farmer, {
    service: "ploughing", acres: 3, landAccess: "easy", landCondition: "", landClearance: "cleared",
    district: "Bo", village: "Testville", preferredDate: inDays(10), alternateDate: null, notes: "",
    contactName: label, contactPhone: "76000001", contactEmail: `${farmer}@example.test`,
  });
}

const owner = await user("Owner", "provider");
const biz = await business(owner, "Clash Co");
// Ploughing takes a tractor and a plough, and since 9 Dec 2026 the server checks that itself.
const TRACTOR_SPECS = { power: "90", hitch: "Three-point category 2", lift: "2500" };
const PLOUGH_SPECS = { powerNeeded: "70", hitch: "Three-point category 2" };
const tractor = await addApproved(biz, owner, {
  name: "Tractor A", kind: "tractor", identifier: "REG-1", ownership: "owned", notes: "", specs: TRACTOR_SPECS,
});
const plough = await addApproved(biz, owner, {
  name: "Plough A", kind: "plough", identifier: "PLO-1", ownership: "owned", notes: "", specs: PLOUGH_SPECS,
});
// A quote now names an actual operator as well as actual machines, and holds both.
const driver = await operator(biz, "Driver A");
const kit = (over: {
  amountMinor: number; startDate: string; daysToComplete: number;
  assetIds?: string[]; operatorId?: string; includes?: string;
}) => {
  // The total is the daily rate times the days, and sendQuote refuses a quote whose three
  // numbers disagree (Joseph, 25 Nov 2026), so the fixture derives the rate rather than
  // carrying a fixed one that happens to contradict the amount a case asked for.
  const rate = over.amountMinor / over.daysToComplete;
  if (!Number.isInteger(rate)) throw new Error(`${over.amountMinor} does not divide into ${over.daysToComplete} days`);
  return { includes: "Tractor", note: "", dailyRateMinor: rate, assetIds: [tractor.id, plough.id], operatorId: driver, ...over };
};

console.log("\nDays to complete set the job window");
const f1 = await user("Farmer One");
const r1 = await request(f1, "Farmer One");
const q1 = await quotes.sendQuote(r1.id, biz, owner, kit({ amountMinor: 100000, startDate: inDays(10), daysToComplete: 5 }));
if (!q1.ok) throw new Error(q1.reason);
ok("the quote carries the machines it named", q1.quote.assetIds.length === 2);
ok("five days from the start date ends four days later", quotes.endDateOf(q1.quote) === inDays(14));

const a1 = await quotes.acceptQuote(q1.quote.id, f1);
ok("the farmer can accept it", a1.ok);
const j1 = (await jobs.jobForRequest(r1.id))!;
ok("accepting schedules the job for the quoted window", j1.startDate === inDays(10) && j1.endDate === inDays(14));
ok("accepting commits the machine to it", j1.assetIds.includes(tractor.id));
ok("the job is scheduled, not left unscheduled", j1.status === "scheduled");

// Karim's handover of 23 November reverses what the 22 November call agreed: sending a quote now
// holds the resources, so a second overlapping quote on the same tractor is refused outright
// rather than allowed and then beaten to acceptance. Handover case A05.
console.log("\nSending a quote holds the resources");
const f2 = await user("Farmer Two");
const r2 = await request(f2, "Farmer Two");
// Overlaps the window the first quote holds (11-15 against 10-14).
const q2 = await quotes.sendQuote(r2.id, biz, owner, kit({ amountMinor: 90000, startDate: inDays(11), daysToComplete: 5 }));
ok("the same machine cannot be quoted twice over the same days", !q2.ok);
ok("and the refusal names the machine", !q2.ok && q2.reason.includes("Tractor A"));
ok("the refused quote left nothing behind", (await quotes.listForRequest(r2.id)).length === 0);
ok("nor any stray hold", (await holds.forRequest(r2.id)).length === 0);

const f3 = await user("Farmer Three");
const r3 = await request(f3, "Farmer Three");
// The day after the first window ends is no longer free: since migration 028 a hold covers the
// work plus a day's travel each side, so the first quote (10-14) blocks 9-15 and the machine is
// not available again until the 16th. The old test asked for the 15th and passing it would have
// meant the travel allowance was doing nothing.
const stillTravelling = await quotes.sendQuote(r3.id, biz, owner, kit({ amountMinor: 80000, startDate: inDays(15), daysToComplete: 2 }));
ok("the day the machine travels is not offered as free", !stillTravelling.ok);
ok("and the refusal offers the first date that would work",
  !stillTravelling.ok && stillTravelling.reason.includes("The earliest everything is free is"));
const q3 = await quotes.sendQuote(r3.id, biz, owner, kit({ amountMinor: 80000, startDate: inDays(17), daysToComplete: 2 }));
ok("the same machine can be quoted once the travel is clear", q3.ok);
if (!q3.ok) throw new Error(q3.reason);
ok("and that farmer can accept", (await quotes.acceptQuote(q3.quote.id, f3)).ok);

console.log("\nThe operator is held too, and the whole set moves together");
const f6 = await user("Farmer Six");
const r6 = await request(f6, "Farmer Six");
const spare = await addApproved(biz, owner, {
  name: "Tractor B", kind: "tractor", identifier: "REG-2", ownership: "owned", notes: "", specs: TRACTOR_SPECS,
});
const sparePlough = await addApproved(biz, owner, {
  name: "Plough B", kind: "plough", identifier: "PLO-2", ownership: "owned", notes: "", specs: PLOUGH_SPECS,
});
// A different machine, but the same driver, over days the first quote already holds.
const q6 = await quotes.sendQuote(r6.id, biz, owner, kit({
  amountMinor: 60000, startDate: inDays(11), daysToComplete: 2, assetIds: [spare.id, sparePlough.id],
}));
ok("one operator cannot be on two quotes at once", !q6.ok);
ok("and the refusal names the operator", !q6.ok && q6.reason.includes("Driver A"));
ok("the free machine was not left half-held",
  (await holds.clashesFor([{ kind: "equipment", resourceId: spare.id, label: "" }],
    { from: inDays(11), to: inDays(12) }, null, biz)).length === 0);

console.log("\nA quote cannot be sent without actual resources");
const f7 = await user("Farmer Seven");
const r7 = await request(f7, "Farmer Seven");
const noKit = await quotes.sendQuote(r7.id, biz, owner, {
  amountMinor: 50000, includes: "Tractor", startDate: inDays(30), note: "",
  daysToComplete: 1, dailyRateMinor: 50000, assetIds: [], operatorId: driver,
});
ok("no equipment is refused", !noKit.ok && noKit.reason.includes("equipment"));
const noDriver = await quotes.sendQuote(r7.id, biz, owner, {
  amountMinor: 50000, includes: "Tractor", startDate: inDays(30), note: "",
  daysToComplete: 1, dailyRateMinor: 50000, assetIds: [tractor.id, plough.id], operatorId: "",
});
ok("no operator is refused", !noDriver.ok && noDriver.reason.includes("operator"));

console.log("\nExpiry never runs past the proposed start");
ok("a start far off gets the full 48 hours",
  quotes.expiryFor("2026-11-23T08:00:00.000Z", "2026-12-01") === "2026-11-25T08:00:00.000Z");
ok("a start sooner than that caps the window",
  quotes.expiryFor("2026-11-23T08:00:00.000Z", "2026-11-24") === "2026-11-24T00:00:00.000Z");
const f8 = await user("Farmer Eight");
const r8 = await request(f8, "Farmer Eight");
const tooSoon = await quotes.sendQuote(r8.id, biz, owner, kit({ amountMinor: 50000, startDate: inDays(0), daysToComplete: 1 }));
ok("work starting today cannot be quoted at all", !tooSoon.ok);

console.log("\nChoosing one quote frees what the others held");
const f9 = await user("Farmer Nine");
const r9 = await request(f9, "Farmer Nine");
const rival = await providerFixture("Rival");
const mine = await quotes.sendQuote(r9.id, biz, owner, kit({ amountMinor: 70000, startDate: inDays(60), daysToComplete: 2 }));
const theirs = await quotes.sendQuote(r9.id, rival.biz, rival.owner, quoteInput(rival, inDays(60)));
if (!mine.ok || !theirs.ok) throw new Error("two-provider fixture failed");
// A tractor, a plough and a driver each.
ok("both providers hold their own resources", (await holds.forRequest(r9.id)).length === 6);
ok("the farmer accepts one", (await quotes.acceptQuote(mine.quote.id, f9)).ok);
ok("the loser's holds are released", (await holds.forQuote(theirs.quote.id)).every((h) => h.status === "released"));
ok("the winner's holds are converted, not released", (await holds.forQuote(mine.quote.id)).every((h) => h.status === "converted"));

console.log("\nA quote lapses after 48 hours");
const f4 = await user("Farmer Four");
const r4 = await request(f4, "Farmer Four");
const q4 = await quotes.sendQuote(r4.id, biz, owner, kit({ amountMinor: 70000, startDate: inDays(40), daysToComplete: 1 }));
if (!q4.ok) throw new Error(q4.reason);
ok("a fresh quote has not expired", !quotes.isExpired(q4.quote));
// Age it past the window.
// The stored instant is what everything reads now, so ageing a quote has to move it too.
const old = new Date(Date.now() - 49 * 3600_000).toISOString();
await db.run("UPDATE quote SET created_at=?, expires_at=? WHERE id=?",
  old, new Date(Date.now() - 3600_000).toISOString(), q4.quote.id);
await db.run("UPDATE resource_hold SET expires_at=? WHERE quote_id=?",
  new Date(Date.now() - 3600_000).toISOString(), q4.quote.id);
const aged = (await quotes.getQuote(q4.quote.id))!;
ok("a quote older than 48 hours has expired", quotes.isExpired(aged));
const a4 = await quotes.acceptQuote(aged.id, f4);
ok("an expired quote cannot be accepted", !a4.ok);
ok("and says why", !a4.ok && a4.reason.includes("48 hours"));
ok("the sweep releases what it was holding", (await holds.sweepExpired()).holds > 0);
ok("and the machine is free again",
  (await holds.clashesFor([{ kind: "equipment", resourceId: tractor.id, label: "" }],
    { from: inDays(40), to: inDays(40) }, null, biz)).length === 0);
ok("the sweep tells both sides once", (await quotes.sweepExpiredQuotes()) === 2);
ok("and does not tell them twice", (await quotes.sweepExpiredQuotes()) === 0);

console.log("\nAn inspection stops the price, and the farmer can answer it");
const f5 = await user("Farmer Five");
const r5 = await request(f5, "Farmer Five");
await inspections.saveInspection(r5.id, biz, owner, { status: "required", scheduledFor: "", findings: "", openQuestions: "" });
ok("a required inspection blocks the quote", (await inspections.inspectionBlocksQuote(r5.id, biz)) !== null);
ok("the farmer can put a day forward", await inspections.proposeInspectionTime(r5.id, biz, f5, inDays(3), "10:00", "farmer"));
ok("the proposal is waiting on the provider", (await inspections.inspectionFor(r5.id, biz))?.proposedSide === "farmer");
ok("the farmer cannot accept their own suggestion", (await inspections.acceptInspectionTime(r5.id, biz, f5, "farmer")) === null);
ok("the provider can suggest another time instead", await inspections.proposeInspectionTime(r5.id, biz, owner, inDays(4), "14:00", "provider"));
const booked = await inspections.acceptInspectionTime(r5.id, biz, f5, "farmer");
ok("the farmer accepting the provider's time books the visit", booked?.day === inDays(4) && booked.time === "14:00");
const afterBooking = await inspections.inspectionFor(r5.id, biz);
ok("the booked visit carries the agreed day and time", afterBooking?.status === "scheduled" && afterBooking.scheduledFor === inDays(4) && afterBooking.scheduledTime === "14:00" && !afterBooking.proposedFor);
await inspections.saveInspection(r5.id, biz, owner, { status: "scheduled", scheduledFor: inDays(4), findings: "", openQuestions: "" });
ok("confirming it clears the proposal", (await inspections.inspectionFor(r5.id, biz))?.proposedFor === "");
ok("a booked inspection still blocks the quote", (await inspections.inspectionBlocksQuote(r5.id, biz)) !== null);
await inspections.saveInspection(r5.id, biz, owner, { status: "completed", scheduledFor: inDays(0), findings: "Wet at the south end", openQuestions: "" });
ok("a completed inspection lets the price through", (await inspections.inspectionBlocksQuote(r5.id, biz)) === null);
ok("staff see it only while it is open", (await inspections.openInspections()).every((i) => i.requestId !== r5.id));

/* ------------------------------------------- the total is arithmetic, not a typed figure */

console.log("\nA quote's total has to be its daily rate times its days");
const fp = await user("Farmer Priced");
const rp = await request(fp, "Farmer Priced");
const consistent = await quotes.sendQuote(rp.id, biz, owner, {
  // Far out, so this case does not collide with the holds the earlier ones placed.
  includes: "Fuel", note: "", startDate: inDays(300), daysToComplete: 3,
  dailyRateMinor: 20000, amountMinor: 60000, assetIds: [tractor.id, plough.id], operatorId: driver,
});
ok("three days at 200.00 is 600.00", consistent.ok);

const rp2 = await request(await user("Farmer Priced Two"), "Farmer Priced Two");
const inconsistent = await quotes.sendQuote(rp2.id, biz, owner, {
  includes: "Fuel", note: "", startDate: inDays(310), daysToComplete: 3,
  dailyRateMinor: 20000, amountMinor: 99999, assetIds: [tractor.id, plough.id], operatorId: driver,
});
// The form never posts a total, but the form is not the only way in. A caller that supplies one
// of its own is refused rather than quietly believed.
ok("a total that disagrees with the rate is refused", !inconsistent.ok);
ok("and the refusal says what the total should be",
  !inconsistent.ok && inconsistent.reason.includes("daily rate times the days"));

console.log("\nWhat the price covers is two ticks, in the farmer's words");
ok("the quote carries them", (await quotes.currentQuote(rp.id, biz))?.includes === "Fuel");

// R-01, 9 Dec 2026: withdrawing a request before accepting used to mark only the request. Its
// quote went on waiting and its machine stayed reserved until the provider withdrew by hand.
console.log("\nWithdrawing a request closes its quotes and frees what they held");
const fw = await user("Farmer Withdraws");
const rw = await request(fw, "Farmer Withdraws");
const qw = await quotes.sendQuote(rw.id, biz, owner, kit({ amountMinor: 60000, startDate: inDays(400), daysToComplete: 3 }));
if (!qw.ok) throw new Error(qw.reason);
ok("the quote holds the machine to begin with", (await holds.forRequest(rw.id)).length > 0);
ok("the farmer can withdraw before accepting", await requests.cancel(fw, rw.id));
ok("the quote is closed, not left waiting", (await quotes.getQuote(qw.quote.id))?.status === "withdrawn");
ok("nothing is held for the withdrawn request", (await holds.forRequest(rw.id)).length === 0);
ok("the provider is told the farmer withdrew", quotes.quoteStatusLabel("withdrawn", "cancelled").includes("farmer withdrew"));
const staleAccept = await quotes.acceptQuote(qw.quote.id, fw);
ok("a stale acceptance is refused", !staleAccept.ok);
ok("and no job is made", !(await jobs.jobForRequest(rw.id)));
const fw2 = await user("Farmer After");
const rw2 = await request(fw2, "Farmer After");
const again = await quotes.sendQuote(rw2.id, biz, owner, kit({ amountMinor: 60000, startDate: inDays(400), daysToComplete: 3 }));
ok("the same machine can be quoted for the same days straight away", again.ok);
ok("withdrawing twice changes nothing", !(await requests.cancel(fw, rw.id)));
ok("and does not free the later request's hold", (await holds.forRequest(rw2.id)).length > 0);
const late = await quotes.sendQuote(rw.id, biz, owner, kit({ amountMinor: 60000, startDate: inDays(420), daysToComplete: 3 }));
ok("no new quote can be sent on the withdrawn request", !late.ok);

console.log("\nA withdrawal and an acceptance at the same moment: one of them, never both");
const fr = await user("Farmer Races");
const rr = await request(fr, "Farmer Races");
const qr = await quotes.sendQuote(rr.id, biz, owner, kit({ amountMinor: 60000, startDate: inDays(440), daysToComplete: 3 }));
if (!qr.ok) throw new Error(qr.reason);
const [wd, ac] = await Promise.all([requests.cancel(fr, rr.id), quotes.acceptQuote(qr.quote.id, fr)]);
ok("exactly one of them succeeds", Number(wd) + Number(ac.ok) === 1);
const rrNow = (await requests.getById(rr.id))!;
const jobNow = await jobs.jobForRequest(rr.id);
ok("and the records agree with whichever won", wd
  ? rrNow.status === "cancelled" && !jobNow && (await holds.forRequest(rr.id)).length === 0
  : rrNow.status === "in_progress" && Boolean(jobNow));

// Go-live T2/T4 and R-05/R-06, 9 Dec 2026: what a quote commits is checked by the server itself,
// not only by the form, when it is sent and again when it is accepted.
console.log("\nThe server refuses a quote whose kit, operator or lease cannot do the work");
{
  const pairing = await import("../src/lib/pairing");
  const TRACTOR = { power: "90", hitch: "Three-point category 2", lift: "2500" };
  const PLOUGH = { powerNeeded: "70", hitch: "Three-point category 2" };
  const kOwner = await user("Kit Owner", "provider");
  const kBiz = await business(kOwner, "Kit Co");
  const kDriver = await operator(kBiz, "Kit Driver");
  const kTractor = await addApproved(kBiz, kOwner, { name: "Kit Tractor", kind: "tractor", identifier: "KT-1", ownership: "owned", notes: "", specs: TRACTOR });
  const kPlough = await addApproved(kBiz, kOwner, { name: "Kit Plough", kind: "plough", identifier: "KP-1", ownership: "owned", notes: "", specs: PLOUGH });
  await pairing.savePairing(kBiz, kOwner, { machineId: kTractor.id, implementId: kPlough.id, service: "ploughing", verdict: "compatible", basis: "Measured" });
  const kitQuote = (assetIds: string[], operatorId: string, start: number) => ({
    includes: "Fuel", note: "", startDate: inDays(start), daysToComplete: 2, dailyRateMinor: 10000, amountMinor: 20000, assetIds, operatorId,
  });

  const rk1 = await request(await user("Kit Farmer One"), "Kit Farmer One");
  const noPlough = await quotes.sendQuote(rk1.id, kBiz, kOwner, kitQuote([kTractor.id], kDriver, 500));
  ok("a ploughing quote with a tractor and no plough is refused", !noPlough.ok);
  ok("and says the plough is missing", !noPlough.ok && noPlough.reason.includes("plough"));
  ok("it held nothing", (await holds.forRequest(rk1.id)).length === 0);

  const strangerOwner = await user("Stranger Owner", "provider");
  const strangerBiz = await business(strangerOwner, "Stranger Co");
  const strangerDriver = await operator(strangerBiz, "Not Theirs");
  const wrongOperator = await quotes.sendQuote(rk1.id, kBiz, kOwner, kitQuote([kTractor.id, kPlough.id], strangerDriver, 500));
  ok("an operator from another business is refused", !wrongOperator.ok);
  ok("so is one that does not exist", !(await quotes.sendQuote(rk1.id, kBiz, kOwner, kitQuote([kTractor.id, kPlough.id], "nobody", 500))).ok);
  ok("the right tractor, plough and operator are accepted", (await quotes.sendQuote(rk1.id, kBiz, kOwner, kitQuote([kTractor.id, kPlough.id], kDriver, 500))).ok);

  // A leased tractor whose lease ends before the work does.
  const leased = await addApproved(kBiz, kOwner, {
    name: "Leased Tractor", kind: "tractor", identifier: "KT-2", ownership: "leased", notes: "", specs: TRACTOR,
    leaseFrom: inDays(0), leaseTo: inDays(510),
  });
  await pairing.savePairing(kBiz, kOwner, { machineId: leased.id, implementId: kPlough.id, service: "ploughing", verdict: "compatible", basis: "Measured" });
  const rk2 = await request(await user("Kit Farmer Two"), "Kit Farmer Two");
  const pastLease = await quotes.sendQuote(rk2.id, kBiz, kOwner, kitQuote([leased.id, kPlough.id], kDriver, 520));
  ok("a leased machine cannot be quoted for days after its lease ends", !pastLease.ok);
  ok("and the refusal names the lease end", !pastLease.ok && pastLease.reason.includes(inDays(510)));
  const inLease = await quotes.sendQuote(rk2.id, kBiz, kOwner, kitQuote([leased.id, kPlough.id], kDriver, 505));
  ok("inside the lease it can", inLease.ok);
  if (!inLease.ok) throw new Error(inLease.reason);
  // The lease is cut short after the quote went out; accepting must not turn it into a booking.
  await db.run("UPDATE equipment SET lease_to=? WHERE id=?", inDays(505), leased.id);
  const fk2 = (await requests.getById(rk2.id))!;
  const lateAccept = await quotes.acceptQuote(inLease.quote.id, fk2.farmerId!);
  ok("a quote whose lease no longer covers the work cannot be accepted", !lateAccept.ok);
  ok("and no job is made", !(await jobs.jobForRequest(rk2.id)));

  let threw = false;
  try {
    await equipment.addAsset(kBiz, kOwner, {
      name: "Backwards Lease", kind: "tractor", identifier: "KT-3", ownership: "leased", notes: "", specs: TRACTOR,
      leaseFrom: inDays(30), leaseTo: inDays(10),
    });
  } catch { threw = true; }
  ok("a lease that ends before it starts cannot be stored", threw);
  ok("and nothing was written", !(await db.get("SELECT 1 FROM equipment WHERE name='Backwards Lease'")));

  // Joseph, 11 Dec 2026: no open-ended leases.
  let openEnded = false;
  try {
    await equipment.addAsset(kBiz, kOwner, {
      name: "Open Lease", kind: "tractor", identifier: "KT-4", ownership: "leased", notes: "", specs: TRACTOR, leaseFrom: inDays(1),
    });
  } catch { openEnded = true; }
  ok("a leased machine without an end date cannot be stored", openEnded);
  // One saved before the rule cannot be used until the end date is added.
  const legacy = await equipment.addAsset(kBiz, kOwner, {
    name: "Old Lease", kind: "tractor", identifier: "KT-5", ownership: "leased", notes: "", specs: TRACTOR, leaseFrom: inDays(1), leaseTo: inDays(90),
  });
  await db.run("UPDATE equipment SET lease_to='', review='approved' WHERE id=?", legacy.id);
  const old = (await equipment.getAsset(kBiz, legacy.id))!;
  ok("an older lease with no end date makes the machine unavailable", equipment.unavailableReason(old, inDays(5)) === "Lease end date missing");
}

console.log(`\n${n - fails.length}/${n} checks passed.`);
if (fails.length) process.exit(1);
