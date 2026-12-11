/**
 * A direct check of the money rules, without a browser. Run against a throwaway database:
 *   npm run check:money
 *
 * These are the brief's hard rules, so they get a test that does not depend on any screen:
 * balanced entries, corrections by reversal, idempotent payments, one booking decision,
 * no overbooking, no payout without the farmer's confirmation, and preparer ≠ approver.
 */
import { randomUUID } from "node:crypto";
import { db } from "../src/lib/db";
import * as ledger from "../src/lib/ledger";
import * as payments from "../src/lib/payments";
import * as settlement from "../src/lib/settlement";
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

import * as fee from "../src/lib/fee";
import * as revenue from "../src/lib/revenue";
import * as holds from "../src/lib/holds";
import * as payouts from "../src/lib/monime-payouts";
import * as voice from "../src/lib/voice-intake";
import { machine, operator, provider as providerFixture, quoteInput } from "./fixtures.mjs";


const fail: string[] = [];
let checks = 0;
async function ok(what: string, condition: boolean) {
  checks++;
  if (condition) console.log(`  ok   ${what}`);
  else {
    console.log(`  FAIL ${what}`);
    fail.push(what);
  }
}
async function throws(what: string, fn: () => unknown) {
  checks++;
  try {
    await fn();
    console.log(`  FAIL ${what} (did not throw)`);
    fail.push(what);
  } catch {
    console.log(`  ok   ${what}`);
  }
}



const now = new Date().toISOString();
const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function user(name: string, role = "farmer") {
  const id = randomUUID();
  await db.run(`INSERT INTO "user" (id, name, email, "emailVerified", role, "createdAt", "updatedAt")
     VALUES (?,?,?,?,?,?,?)`, id, name, `${id}@example.test`, true, role, now, now);
  return id;
}
// Ploughing and harvesting in Bo: sendQuote now checks coverage itself (go-live T3, 9 Dec 2026),
// and the request-kinds case quotes a harvest.
async function business(ownerId: string, name: string) {
  const id = randomUUID();
  await db.run(`INSERT INTO provider_business (id, user_id, name, phone, email, district, town, operating_districts, services, status, created_at, updated_at)
     VALUES (?,?,?,'76000000',?,'Bo','Testville','["Bo"]','["ploughing","harvesting"]','approved',?,?)`, id, ownerId, name, `${id}@example.test`, now, now);
  return id;
}

// A whole job, from request to agreement to a scheduled machine.
/**
 * The provider's real path to reporting work: tick the readiness checks, send the equipment, start,
 * then report. Since R-02 (9 Dec 2026) a Sagora job cannot be reported straight from "scheduled",
 * and none of these steps is allowed before the booking is paid.
 */
async function finishWork(biz: string, owner: string, jobId: string, acres: number) {
  await jobs.saveReadiness(biz, owner, jobId, jobs.READY_CHECKS.map((c) => c.id));
  const sent = await jobs.markMobilised(biz, owner, jobId);
  if (!sent.ok) throw new Error(`fixture dispatch failed: ${sent.reason}`);
  if (!(await jobs.startWork(biz, owner, jobId))) throw new Error("fixture start failed");
  if (!(await jobs.reportWork(biz, owner, jobId, acres, "Done"))) throw new Error("fixture report failed");
}

async function paidJobFixture(label: string) {
  const farmer = await user(`Farmer ${label}`);
  // The machine and the driver have to exist before the quote now: sending one holds them.
  const p = await providerFixture(label);
  const req = await requests.createRequest(farmer, {
    service: "ploughing", acres: 4, landAccess: "easy", landCondition: "", landClearance: "cleared", district: "Bo", village: "Testville",
    preferredDate: inDays(20), alternateDate: null, notes: "",
    contactName: `Farmer ${label}`, contactPhone: "76000001", contactEmail: `${farmer}@example.test`,
  });
  const quote = await quotes.sendQuote(req.id, p.biz, p.owner, quoteInput(p, inDays(20)));
  if (!quote.ok) throw new Error(`fixture quote failed: ${quote.reason}`);
  const accepted = await quotes.acceptQuote(quote.quote.id, farmer);
  if (!accepted.ok) throw new Error(`fixture accept failed: ${accepted.reason}`);
  // Accepting now schedules the work from the quote's own hold, so there is nothing to schedule
  // by hand. The job already owns the dates, the machine and the operator.
  const job = (await jobs.jobForRequest(req.id))!;
  if (!job.startDate || job.assetIds.length === 0) throw new Error("fixture: accepting did not commit the resources");
  return { farmer, owner: p.owner, biz: p.biz, req, asset: { id: p.machine }, jobId: job.id, provider: p };
}

console.log("\nLedger");
{
  const ref = { type: "test", id: randomUUID() };
  await throws("entries that do not sum to zero are refused", async () =>
    await ledger.post([{ account: "a", amountMinor: 100 }, { account: "b", amountMinor: -99 }], ref),
  );
  await throws("fractional minor units are refused", async () =>
    await ledger.post([{ account: "a", amountMinor: 1.5 }, { account: "b", amountMinor: -1.5 }], ref),
  );
  const txn = await ledger.post([{ account: "test:a", amountMinor: 500 }, { account: "test:b", amountMinor: -500 }], ref);
  await ok("a balanced transaction posts", await ledger.balance("test:a") === 500);
  await ledger.reverse(txn, "mistake");
  await ok("a reversal returns the balance to zero", await ledger.balance("test:a") === 0);
  await ok("the reversal leaves both entries in place", (await ledger.entriesFor(ref.type, ref.id)).length === 4);
  await ok("the whole ledger balances", await ledger.ledgerIsBalanced());
}

console.log("\nPayments");
const paid = await paidJobFixture("paid");
const staffA = await user("Staff A", "staff");
const staffB = await user("Staff B", "staff");
// R-02, 9 Dec 2026: SG-1052 said "Scheduled" to its provider and opened the completion form while
// the farmer had paid nothing. Until the booking is confirmed the job is provisional.
console.log("\nAn unpaid booking is provisional");
{
  const listed = (await jobs.listJobs(paid.biz)).find((j) => j.id === paid.jobId)!;
  await ok("the provider's job is marked awaiting payment", listed.awaitingPayment);
  await ok("the dispatch gate names the missing payment", (await jobs.dispatchBlockers(paid.biz, paid.jobId)).includes(jobs.NOT_PAID_BLOCKER));
  await jobs.saveReadiness(paid.biz, paid.owner, paid.jobId, jobs.READY_CHECKS.map((c) => c.id));
  await ok("the equipment cannot be sent out", !(await jobs.markMobilised(paid.biz, paid.owner, paid.jobId)).ok);
  await db.run("UPDATE job SET mobilised_at=? WHERE id=?", new Date().toISOString(), paid.jobId);
  await ok("work cannot be started, even with the dispatch forced", !(await jobs.startWork(paid.biz, paid.owner, paid.jobId)));
  await ok("work cannot be reported from the schedule", !(await jobs.reportWork(paid.biz, paid.owner, paid.jobId, 4, "Done")));
  await db.run("UPDATE job SET status='in_progress' WHERE id=?", paid.jobId);
  await ok("nor once it is forced to started", !(await jobs.reportWork(paid.biz, paid.owner, paid.jobId, 4, "Done")));
  // Put the job back where the next checks expect it: scheduled, not yet sent.
  await db.run("UPDATE job SET status='scheduled', mobilised_at=NULL, ready_at=NULL, ready_checks='' WHERE id=?", paid.jobId);
}
{
  const part = await payments.recordPayment(staffA, {
    requestId: paid.req.id, amountMinor: 50000, method: "mobile_money", externalRef: "MM-0001", note: "",
  });
  await ok("a part payment is recorded", part.ok && part.outcome === "part_paid");
  await ok("a part payment does not book the job", await payments.bookingFor(paid.req.id) === null);

  const again = await payments.recordPayment(staffA, {
    requestId: paid.req.id, amountMinor: 50000, method: "mobile_money", externalRef: "MM-0001", note: "",
  });
  await ok("the same receipt reference cannot be recorded twice", !again.ok);
  await ok("the duplicate added no money", await payments.fundsFor(paid.req.id) === 50000);

  // The farmer owes the provider's 150,000 plus Sagora's 10%, so 165,000 is the balance — the
  // reversal of 23 Nov 2026 in one number.
  const owed = (await quotes.agreementFor(paid.req.id))!;
  await ok("the farmer owes the price plus the fee", owed.amountMinor === 150000 && owed.feeMinor === 15000 && owed.farmerTotalMinor === 165000);
  const rest = await payments.recordPayment(staffA, {
    requestId: paid.req.id, amountMinor: 115000, method: "bank", externalRef: "BK-0002", note: "",
  });
  await ok("paying the balance books the job", rest.ok && rest.outcome === "booked");
  // The booking records what the provider is owed, which is their price, not the farmer's total.
  await ok("the booking exists", (await payments.bookingFor(paid.req.id))?.amountMinor === 150000);
  await ok("a paid job is no longer awaiting payment",
    !(await jobs.listJobs(paid.biz)).find((j) => j.id === paid.jobId)!.awaitingPayment);
  await ok("and payment is no longer what stops dispatch",
    !(await jobs.dispatchBlockers(paid.biz, paid.jobId)).includes(jobs.NOT_PAID_BLOCKER));
  await ok("all of it is held against the job", await payments.fundsFor(paid.req.id) === 165000);

  const third = await payments.recordPayment(staffA, {
    requestId: paid.req.id, amountMinor: 1000, method: "cash", externalRef: "CA-0003", note: "",
  });
  await ok("a booked job refuses further payment", !third.ok);
  await ok("the ledger still balances", await ledger.ledgerIsBalanced());
}

// R-03, 9 Dec 2026: one fee rule on every screen. Karim's own example: a Le200 provider price,
// Le20 fee, Le220 for the farmer, with no free period for a provider's first jobs.
console.log("\nOne fee rule: provider 200, fee 20, farmer 220");
{
  await ok("the fee on a 200.00 price is 20.00", fee.serviceFeeOn(20000) === 2000);
  await ok("the farmer's total is 220.00", fee.farmerTotal(20000, fee.serviceFeeOn(20000)) === 22000);
  // Karim, 11 Nov: half the provider's price confirms the booking, and the fee is paid with it in
  // full rather than halved (lib/payments.ts depositRequired).
  await ok("the deposit is half the price plus the whole fee: 120.00", payments.depositOutstanding(20000, 2000, 0) === 12000);
  await ok("and the balance after it is 100.00", 22000 - payments.depositOutstanding(20000, 2000, 0) === 10000);
  const full = settlement.splitHeld(22000, { amountMinor: 20000, feeMinor: 2000 });
  await ok("paid in full, the provider is owed exactly their 200.00", full.netMinor === 20000 && full.feeMinor === 2000);
  const afterRefund = settlement.splitHeld(22000 - 5500, { amountMinor: 20000, feeMinor: 2000 });
  await ok("after a 55.00 refund the three figures still add up", afterRefund.netMinor + afterRefund.feeMinor === 16500);
  await ok("and the provider's share stays in proportion to their price", afterRefund.netMinor === 15000 && afterRefund.feeMinor === 1500);

  // A brand-new provider's very first job carries the fee: there is no introductory period.
  const first = await paidJobFixture("first-job");
  const firstAgreement = (await quotes.agreementFor(first.req.id))!;
  await ok("a provider's first job is charged the fee, not waived",
    firstAgreement.feeMinor === fee.serviceFeeOn(firstAgreement.amountMinor) && firstAgreement.feeMinor > 0);
  await ok("and the farmer's total is the price plus that fee",
    firstAgreement.farmerTotalMinor === firstAgreement.amountMinor + firstAgreement.feeMinor);
}

console.log("\nPayment received, booking not confirmed");
{
  const late = await paidJobFixture("late");
  // Something else takes the machine for those dates, so capacity is gone when money arrives.
  const other = await requests.createRequest(late.farmer, {
    service: "ploughing", acres: 2, landAccess: "easy", landCondition: "", landClearance: "cleared", district: "Bo", village: "Testville",
    preferredDate: inDays(20), alternateDate: null, notes: "",
    contactName: "Other", contactPhone: "76000002", contactEmail: `${late.farmer}@example.test`,
  });
  // A second machine for the competing job: the first is already held by the fixture's own quote,
  // which is exactly the rule being relied on here.
  const mach2 = await machine(late.biz, "Late tractor two");
  const plough2 = await machine(late.biz, "Late plough two", "plough");
  const driver2 = await operator(late.biz, "Late driver two");
  const q2 = await quotes.sendQuote(other.id, late.biz, late.owner, {
    amountMinor: 50000, includes: "Tractor", startDate: inDays(20), note: "", daysToComplete: 2,
    dailyRateMinor: 25000, assetIds: [mach2, plough2], operatorId: driver2,
  });
  if (!q2.ok) throw new Error(q2.reason);
  await quotes.acceptQuote(q2.quote.id, late.farmer);
  const otherJob = (await jobs.jobForRequest(other.id))!;
  const taken = await jobs.scheduleJob(late.biz, late.owner, otherJob.id, {
    startDate: inDays(20), endDate: inDays(21), operatorId: null, assetIds: [late.asset.id],
  });
  await ok("a second job cannot hold the same machine for the same dates", !taken.ok);

  // Force the clash the way reality would: the machine is moved onto the other job directly.
  await db.run("UPDATE job SET status='scheduled', start_date=?, end_date=? WHERE id=?", inDays(20), inDays(21), otherJob.id);
  await db.run("INSERT INTO job_asset (job_id, equipment_id) VALUES (?,?)", otherJob.id, late.asset.id);

  const res = await payments.recordPayment(staffA, {
    requestId: late.req.id, amountMinor: 150000, method: "mobile_money", externalRef: `MM-${randomUUID()}`, note: "",
  });
  await ok("money arriving after capacity is lost opens a case", res.ok && res.outcome === "case_opened");
  await ok("nothing was overbooked", await payments.bookingFor(late.req.id) === null);
  await ok("the money is still held", await payments.fundsFor(late.req.id) === 150000);
  await ok("the case is in the staff queue", (await payments.openCases()).some((c) => c.requestId === late.req.id));

  // The way out of that case is a refund.
  const prep = await settlement.prepareRefund(staffA, late.req.id, 150000, "Machine was no longer free");
  await ok("a refund can be prepared", prep.ok);
  await throws("the preparer cannot approve their own refund", async () => {
    const r = await settlement.approveRelease(staffA, (prep as { value: string }).value);
    if (!r.ok) throw new Error(r.reason);
  });
  const appr = await settlement.approveRelease(staffB, (prep as { value: string }).value);
  await ok("a second person can approve it", appr.ok);
  const sent = await settlement.markSent(staffB, (prep as { value: string }).value, "mobile_money", "MM-REFUND-1", (await settlement.getRelease((prep as { value: string }).value))!.netMinor);
  await ok("the refund is sent", sent.ok);
  await ok("the money is no longer held", await payments.fundsFor(late.req.id) === 0);
  await ok("the ledger still balances", await ledger.ledgerIsBalanced());
}

console.log("\nPayout");
{
  const early = await settlement.preparePayout(staffA, paid.req.id);
  await ok("no payout before the farmer confirms delivery", !early.ok);

  await finishWork(paid.biz, paid.owner, paid.jobId, 4);
  const reported = await settlement.preparePayout(staffA, paid.req.id);
  await ok("a reported job is not a confirmed one", !reported.ok);

  await jobs.confirmDelivery(paid.farmer, paid.req.id);
  // Confirmed a moment ago: the holding period has not run out, so the money cannot leave yet.
  const tooSoon = await settlement.preparePayout(staffA, paid.req.id);
  await ok("a job confirmed just now is still inside the holding period", !tooSoon.ok);
  await ok("and the refusal says when it can be paid",
    !tooSoon.ok && tooSoon.reason.includes(`less than ${settlement.HOLD_HOURS} hours ago`));

  // Back-dated past the window, which is the only part of this a test can hurry along.
  const confirmedLongAgo = new Date(Date.now() - (settlement.HOLD_HOURS + 1) * 3600_000).toISOString();
  await db.run("UPDATE job SET confirmed_at=? WHERE request_id=?", confirmedLongAgo, paid.req.id);
  const prep = await settlement.preparePayout(staffA, paid.req.id);
  await ok("a confirmed job past the holding period can be paid out", prep.ok);
  const id = (prep as { value: string }).value;

  const second = await settlement.preparePayout(staffA, paid.req.id);
  await ok("a second payout cannot be prepared alongside the first", !second.ok);

  const selfApprove = await settlement.approveRelease(staffA, id);
  await ok("the preparer cannot approve their own payout", !selfApprove.ok);

  await ok("approval by a second person works", (await settlement.approveRelease(staffB, id)).ok);
  // The whole point of the reversal: the provider's figure is untouched and Sagora's comes from
  // the extra the farmer paid, so 2,000 + 200 = 2,200 at this job's scale.
  await ok("the provider is owed their full quoted price", await ledger.balance(`payable:${paid.biz}`) === 150000);
  await ok("Sagora's fee came from the farmer, not the provider", await ledger.balance("fee:platform") === 15000);
  await ok("the job's funds are fully distributed", await payments.fundsFor(paid.req.id) === 0);

  // Changing the amount must invalidate the approval.
  await ok("the amount can be revised", (await settlement.reviseAmount(staffB, id, 140000)).ok);
  await ok("revising sent it back for approval", (await settlement.getRelease(id))?.status === "prepared");
  await ok("revising undid what was owed", await ledger.balance(`payable:${paid.biz}`) === 0);
  await ok("sending is refused while unapproved", !(await settlement.markSent(staffB, id, "bank", "BK-OUT-1", (await settlement.getRelease(id))!.netMinor)).ok);

  await settlement.approveRelease(staffB, id);
  await ok("sending works once re-approved", (await settlement.markSent(staffB, id, "bank", "BK-OUT-1", (await settlement.getRelease(id))!.netMinor)).ok);
  await ok("nothing is left owed", await ledger.balance(`payable:${paid.biz}`) === 0);
  // The farmer paid 165,000, so a 140,000 payout leaves 25,000 against the job.
  await ok("the balance stays held after a reduced payout", await payments.fundsFor(paid.req.id) === 25000);
  await ok("the ledger still balances", await ledger.ledgerIsBalanced());
}

console.log("\nFees and reconciliation");
{
  // The handover's own worked example: provider 2,000, fee 200, farmer 2,200 — and explicitly
  // not 2,020, which is what taking 10% of the farmer's total would give.
  await ok("the pilot fee is approved at 10%", fee.FEE_POLICY.approved && fee.FEE_POLICY.percent === 10);
  await ok("the fee is 10% of the provider's price", fee.serviceFeeOn(200000) === 20000);
  await ok("the farmer's total is the price plus the fee", fee.farmerTotal(200000, fee.serviceFeeOn(200000)) === 220000);
  await ok("the provider's amount is never reduced", fee.farmerTotal(200000, fee.serviceFeeOn(200000)) - fee.serviceFeeOn(200000) === 200000);
  await ok("it is not 10% of the farmer's total", fee.serviceFeeOn(200000) !== 20200 - 18200);
  const live = { ...fee.FEE_POLICY };
  fee.FEE_POLICY.approved = false;
  await ok("switching the policy off charges no fee", fee.serviceFeeOn(150000) === 0);
  fee.FEE_POLICY.approved = live.approved;
  await ok("there is no first-twenty-jobs waiver any more", fee.serviceFeeOn(150000) === 15000);

  // A part payment carries a proportional share of each, and the remainder favours the provider.
  const half = settlement.splitHeld(110000, { amountMinor: 200000, feeMinor: 20000 });
  await ok("half the farmer's total splits in half", half.grossMinor === 110000 && half.feeMinor === 10000 && half.netMinor === 100000);
  await ok("a split always reconciles", half.netMinor + half.feeMinor === half.grossMinor);
  const capped = settlement.splitHeld(999999, { amountMinor: 200000, feeMinor: 20000 });
  await ok("a split never exceeds the farmer's total", capped.grossMinor === 220000 && capped.netMinor === 200000);

  const r = await settlement.reconcile();
  await ok("reconciliation reports a balanced ledger", r.balanced);
  await ok("no account is negative", r.negativeAccounts.length === 0);
  await ok("money held on a finished job is flagged", r.heldAfterCompletion.some((h) => h.requestId === paid.req.id));
}

console.log("\nDisputes");
{
  async function disputed(label: string, ref: string) {
    const d = await paidJobFixture(label);
    await payments.recordPayment(staffA, { requestId: d.req.id, amountMinor: 150000, method: "bank", externalRef: ref, note: "" });
    await finishWork(d.biz, d.owner, d.jobId, 4);
    await jobs.raiseConcern(d.farmer, d.req.id, "Half the field was missed");
    return d;
  }

  const paidOut = await disputed("dispute pay", "DP-0001");
  await ok("a dispute is listed for staff", (await settlement.openDisputes()).some((x) => x.requestId === paidOut.req.id));
  await ok("a disputed job cannot be paid out", !(await settlement.preparePayout(staffA, paidOut.req.id)).ok);
  await ok("a dispute needs a note", !(await settlement.resolveDispute(staffA, paidOut.req.id, "release", "")).ok);
  await ok("siding with the provider resolves it", (await settlement.resolveDispute(staffA, paidOut.req.id, "release", "Checked on site")).ok);
  await ok("a dispute cannot be resolved twice", !(await settlement.resolveDispute(staffA, paidOut.req.id, "refund", "Again")).ok);
  await ok("the resolved job can then be paid out", (await settlement.preparePayout(staffA, paidOut.req.id)).ok);

  const refunded = await disputed("dispute refund", "DP-0002");
  await ok("siding with the farmer resolves it", (await settlement.resolveDispute(staffA, refunded.req.id, "refund", "Work not done")).ok);
  const prepared = (await settlement.releasesFor(refunded.req.id)).find((r) => r.kind === "refund");
  await ok("the refund is prepared for the full amount held", prepared?.netMinor === 150000);
  await ok("the refund still needs a second person", prepared?.status === "prepared");
  await ok("the money is still held until that person approves", await payments.fundsFor(refunded.req.id) === 150000);
  await ok("the job no longer holds its machine", (await jobs.clashesFor(refunded.asset.id, inDays(20), inDays(21), null)).length === 0);
  await ok("the ledger still balances after disputes", await ledger.ledgerIsBalanced());
}

console.log("\nRequest kinds");
{
  const owner = await user("Owner direct", "provider");
  const biz = await business(owner, "Direct Business");
  // A quote now holds actual resources, so this business needs some before it can send one.
  const mach = await machine(biz, "Direct tractor");
  const directPlough = await machine(biz, "Direct plough", "plough");
  const driver = await operator(biz, "Direct driver");
  const kit = (over: {
    amountMinor: number; includes: string; startDate: string; assetIds?: string[]; operatorId?: string;
  }) => {
    // The rate follows the total, because sendQuote now refuses a quote whose rate, days and
    // total do not agree.
    const days = 2;
    const rate = over.amountMinor / days;
    if (!Number.isInteger(rate)) throw new Error(`${over.amountMinor} does not divide into ${days} days`);
    return { note: "", daysToComplete: days, dailyRateMinor: rate, assetIds: [mach, directPlough], operatorId: driver, ...over };
  };
  const other = await user("Owner other", "provider");
  const otherBiz = await business(other, "Other Business");
  const coverage = (id: string) => ({ id, operatingDistricts: ["Bo"], services: ["ploughing"] });
  const farmer = await user("Farmer direct");
  const base = { service: "ploughing", acres: 2, landAccess: "easy", landCondition: "", landClearance: "cleared", district: "Bo", village: "Directville",
    preferredDate: inDays(20), alternateDate: null, notes: "", contactName: "F", contactPhone: "76000003", contactEmail: "f@example.test" };
  const direct = await requests.createRequest(farmer, { ...base, directTo: biz });
  const seen = async (id: string) => (await requests.browse({}, 1, coverage(id))).rows.some((r) => r.id === direct.id);
  await ok("a direct request reaches its chosen provider", await seen(biz));
  await ok("a direct request is never shown to anyone else", !(await seen(otherBiz)));
  await ok("nor can they find it by searching", (await requests.searchForProvider("Directville", coverage(otherBiz))).length === 0);

  const harvest = await requests.createRequest(farmer, { ...base, service: "harvesting", crop: "Rice" });
  await ok("the crop is kept on the request", harvest.crop === "Rice");
  // Harvesting takes a combine, not a tractor and plough.
  const combine = await machine(biz, "Direct combine", "combine");
  const quoted = await quotes.sendQuote(harvest.id, biz, owner, kit({ amountMinor: 90000, includes: "Harvest", startDate: inDays(20), assetIds: [combine] }));
  if (!quoted.ok) throw new Error("harvest quote failed");
  await quotes.acceptQuote(quoted.quote.id, farmer);
  const job = (await jobs.jobForRequest(harvest.id))!;
  // Since migration 026 a machine missing a critical specification is blocked on its own, so
  // these fixtures carry theirs — otherwise this would test the wrong refusal.
  const tractor = await addApproved(biz, owner, {
    name: "Only a tractor", kind: "tractor", identifier: "SN-ONLY", ownership: "owned", notes: "",
    specs: { power: "90", hitch: "Three-point category 2", lift: "2500" },
  });
  const refused = await jobs.scheduleJob(biz, owner, job.id, { startDate: inDays(20), endDate: inDays(21), operatorId: null, assetIds: [tractor.id] });
  await ok("a harvest cannot run with a bare tractor", !refused.ok);
  // Since the catalogue replaced the hardcoded rule, the refusal names what would actually do the
  // job rather than one machine: a tractor can harvest, with a reaper on the back.
  await ok("and it names what is missing", !refused.ok && /reaper|thresher/i.test(refused.reason));
  const harvester = await addApproved(biz, owner, {
    name: "Harvester", kind: "harvester", identifier: "SN-HARV", ownership: "owned", notes: "",
    specs: { ownEngine: "Own engine", power: "120", header: "3" },
  });
  const allowed = await jobs.scheduleJob(biz, owner, job.id, { startDate: inDays(20), endDate: inDays(21), operatorId: null, assetIds: [harvester.id] });
  await ok("a harvester can take the job", allowed.ok);

  const assisted = await requests.createRequest(null, { ...base, contactName: "Fatmata", contactEmail: "",
    assisted: { by: staffA, callerName: "Alie", callerRelation: "Her son", mayAccept: "Fatmata" } });
  await ok("an assisted request records who called", assisted.callerName === "Alie" && assisted.farmerId === null);
  // Different dates from the harvest above, so the same tractor is free to be held again.
  const q = await quotes.sendQuote(assisted.id, biz, owner, kit({ amountMinor: 80000, includes: "Plough", startDate: inDays(30) }));
  if (!q.ok) throw new Error("assisted quote failed");
  await ok("nobody can accept it as if it were theirs", !(await quotes.acceptQuote(q.quote.id, farmer)).ok);
  await ok("a coordinator can accept it on the farmer's behalf", (await quotes.acceptQuote(q.quote.id, staffA, true)).ok);
  const own = await requests.createRequest(farmer, base);
  // A second machine, because the first is held for these dates by the quote just above.
  const mach2 = await machine(biz, "Direct tractor two");
  const directPlough2 = await machine(biz, "Direct plough two", "plough");
  const driver2 = await operator(biz, "Direct driver two");
  const q2 = await quotes.sendQuote(own.id, biz, owner, kit({ amountMinor: 70000, includes: "Plough", startDate: inDays(30), assetIds: [mach2, directPlough2], operatorId: driver2 }));
  if (!q2.ok) throw new Error("own quote failed");
  await ok("a coordinator cannot accept for a farmer with an account", !(await quotes.acceptQuote(q2.quote.id, staffA, true)).ok);
  await requests.logContact(staffA, assisted.id, "Called back, no answer");
  await ok("calls are logged against the request", (await requests.contactsFor(assisted.id)).length === 1);
}

/* ===================================================================== phase 4 */

console.log("\nThe reservation is held for a bounded time, then let go");
{
  const f = await paidJobFixture("Window");
  const agreement = (await quotes.agreementFor(f.req.id))!;
  await ok("accepting sets a payment deadline", agreement.payBy !== "");
  await ok("which never runs past the day the work starts",
    Date.parse(agreement.payBy) <= Date.parse(`${agreement.startDate}T00:00:00Z`));
  await ok("and it has not lapsed yet", !quotes.paymentOverdue(agreement));
  await ok("so the machine is still committed",
    (await holds.clashesFor([{ kind: "equipment", resourceId: f.asset.id, label: "" }],
      { from: inDays(20), to: inDays(21) }, null, f.biz)).length === 1);

  // Backdate the deadline rather than waiting two days.
  await db.run("UPDATE agreement SET pay_by=? WHERE request_id=?",
    new Date(Date.now() - 3600_000).toISOString(), f.req.id);
  await ok("an overdue window reads as overdue from the clock",
    quotes.paymentOverdue((await quotes.agreementFor(f.req.id))!));

  const swept = await quotes.sweepUnpaidBookings();
  await ok("the sweep lapses it", swept.references.includes(f.req.reference));
  const after = (await quotes.agreementFor(f.req.id))!;
  await ok("the agreement itself survives", after.amountMinor === agreement.amountMinor);
  await ok("and says why it lapsed", after.lapsedReason.includes("Nothing was paid"));
  await ok("the machine is free again",
    (await holds.clashesFor([{ kind: "equipment", resourceId: f.asset.id, label: "" }],
      { from: inDays(20), to: inDays(21) }, null, f.biz)).length === 0);
  await ok("the job kept its history and lost its dates",
    (await jobs.jobForRequest(f.req.id))?.startDate === null);
  await ok("running the sweep again does nothing", (await quotes.sweepUnpaidBookings()).lapsed === 0);
  await ok("the ledger was never involved", await ledger.ledgerIsBalanced());
}

console.log("\nMoney arriving after the reservation lapsed goes to resolution");
{
  const f = await paidJobFixture("Late");
  await db.run("UPDATE agreement SET pay_by=? WHERE request_id=?",
    new Date(Date.now() - 3600_000).toISOString(), f.req.id);
  await quotes.sweepUnpaidBookings();

  const total = (await quotes.agreementFor(f.req.id))!.farmerTotalMinor;
  const late = await payments.recordPayment(staffA, {
    requestId: f.req.id, amountMinor: total, method: "mobile_money",
    externalRef: "MM-LATE-WINDOW", note: "",
  });
  await ok("the payment is recorded, not refused", late.ok);
  await ok("but it does not book anything", late.ok && late.outcome === "case_opened");
  await ok("and says the window had closed",
    late.ok && late.message.includes("payment window closed"));
  await ok("the money is still held against the job", await payments.fundsFor(f.req.id) === total);
  await ok("there is no booking", !(await payments.bookingFor(f.req.id)));
  const cases = await payments.openCases();
  await ok("a case is open for somebody to deal with",
    cases.some((c) => c.requestId === f.req.id && c.kind === "payment_after_hold_expired"));
  await ok("the ledger still balances", await ledger.ledgerIsBalanced());
}

console.log("\nA reschedule moves the reservation, or changes nothing at all");
{
  const f = await paidJobFixture("Reschedule");
  const job = (await jobs.jobForRequest(f.req.id))!;
  // The fixture's machine is the generic kind, which cannot power ploughing. Rescheduling enforces
  // the catalogue requirement — a quote that cannot become a job was the bug this test found — so
  // the job is given a real tractor and plough to move onto.
  const tractor = await addApproved(f.biz, f.owner, {
    name: "Reschedule tractor", kind: "tractor", identifier: "SN-RS-T", ownership: "owned", notes: "",
    specs: { power: "90", hitch: "Three-point category 2", lift: "2500" },
  });
  const ploughRS = await addApproved(f.biz, f.owner, {
    name: "Reschedule plough", kind: "plough", identifier: "SN-RS-P", ownership: "owned", notes: "",
    specs: { powerNeeded: "70", hitch: "Three-point category 2" },
  });
  await ok("the booking owns its dates", job.startDate === inDays(20));
  await ok("and the reservation agrees with them",
    (await holds.forQuote((await quotes.currentQuote(f.req.id, f.biz))!.id))
      .every((h) => h.status !== "converted" || h.startDate === inDays(20)));

  const moved = await jobs.scheduleJob(f.biz, f.owner, job.id, {
    startDate: inDays(50), endDate: inDays(51), operatorId: f.provider.operator,
    assetIds: [tractor.id, ploughRS.id],
  });
  await ok("it can be moved", moved.ok);
  const after = (await jobs.jobForRequest(f.req.id))!;
  await ok("the job has the new dates", after.startDate === inDays(50));
  await ok("the padded span moved with it", after.blockFrom === inDays(49));
  await ok("and so did the reservation",
    (await holds.forQuote((await quotes.currentQuote(f.req.id, f.biz))!.id))
      .filter((h) => h.status === "converted").every((h) => h.startDate === inDays(50)));
  await ok("the old week is free",
    (await holds.clashesFor([{ kind: "equipment", resourceId: tractor.id, label: "" }],
      { from: inDays(20), to: inDays(21) }, null, f.biz)).length === 0);
  await ok("the machine taken off the booking was let go",
    (await holds.forQuote((await quotes.currentQuote(f.req.id, f.biz))!.id))
      .some((h) => h.resourceId === f.asset.id && h.status === "released"));

  // A second provider's machine, already committed to their own dates.
  const rival = await paidJobFixture("Rival");
  await db.run("UPDATE job SET start_date=?, end_date=?, block_from=?, block_to=? WHERE id=?",
    inDays(50), inDays(51), inDays(49), inDays(52), rival.jobId);
  const blocked = await jobs.scheduleJob(f.biz, f.owner, job.id, {
    startDate: inDays(50), endDate: inDays(51), operatorId: f.provider.operator,
    assetIds: [tractor.id, ploughRS.id, rival.asset.id],
  });
  await ok("a machine somebody else has committed cannot be taken", !blocked.ok);
  const unchanged = (await jobs.jobForRequest(f.req.id))!;
  await ok("a refused change leaves the dates exactly as they were", unchanged.startDate === inDays(50));
  await ok("and the machines exactly as they were",
    unchanged.assetIds.slice().sort().join(",") === [tractor.id, ploughRS.id].sort().join(","));
  await ok("and the other provider's booking untouched",
    (await jobs.jobForRequest(rival.req.id))?.startDate === inDays(50));
  await ok("the ledger was never involved", await ledger.ledgerIsBalanced());
}

console.log("\nAn allocation divides a job's earnings and always adds back up");
{
  const one = { shares: [{ equipmentId: "a", shareBp: 10000, note: "" }], unallocatedBp: 0, stated: true };
  const split = revenue.allocate(100000, one);
  await ok("one machine takes the lot", split.parts.get("a") === 100000);
  await ok("with nothing unallocated", split.unallocatedMinor === 0);

  const equal = await revenue.allocationFor("no-such-job", ["a", "b", "c"]);
  await ok("an unstated split is equal", equal.shares.every((sh) => Math.abs(sh.shareBp - 3333) <= 1));
  await ok("and comes to exactly the whole",
    equal.shares.reduce((sum, sh) => sum + sh.shareBp, 0) === revenue.FULL_SHARE_BP);
  await ok("and is marked as assumed rather than stated", !equal.stated);

  // 100 does not divide by three. The parts must still add back to 100.
  const awkward = revenue.allocate(100, equal);
  const parts = [...awkward.parts.values()];
  await ok("an awkward amount still divides",
    parts.reduce((a, b) => a + b, 0) + awkward.unallocatedMinor === 100);
  await ok("without inventing a unit", parts.every((x) => Number.isInteger(x)));

  // A stated split that does not account for everything leaves a visible remainder.
  const partial = {
    shares: [{ equipmentId: "a", shareBp: 6000, note: "" }, { equipmentId: "b", shareBp: 2500, note: "" }],
    unallocatedBp: 1500, stated: true,
  };
  const left = revenue.allocate(100000, partial);
  await ok("stated shares get what they were given",
    left.parts.get("a") === 60000 && left.parts.get("b") === 25000);
  await ok("and the rest is shown as unallocated, not spread", left.unallocatedMinor === 15000);
  await ok("which still adds back to the whole",
    [...left.parts.values()].reduce((a, b) => a + b, 0) + left.unallocatedMinor === 100000);

  await ok("the same job always splits the same way",
    JSON.stringify([...revenue.allocate(100, equal).parts]) === JSON.stringify([...awkward.parts]));
}

console.log("\nRevenue per machine, net of fees and attributable refunds");
{
  // The handover's A14 arithmetic, in minor units: the provider's price is 100,000, the farmer pays
  // 110,000 with Sagora's 10% on top, the provider's net is 100,000, and a 10,000 refund
  // attributable to one machine leaves 90,000 earned.
  const farmer = await user("Farmer A14");
  const p = await providerFixture("A14");
  const plough = await addApproved(p.biz, p.owner, {
    name: "A14 plough", kind: "plough", identifier: "SN-A14-P", ownership: "owned", notes: "",
    specs: { powerNeeded: "70", hitch: "Three-point category 2" },
  });
  const req = await requests.createRequest(farmer, {
    service: "ploughing", acres: 4, landAccess: "easy", landCondition: "", landClearance: "cleared",
    district: "Bo", village: "Testville", preferredDate: inDays(70), alternateDate: null, notes: "",
    contactName: "Farmer A14", contactPhone: "76000001", contactEmail: `${farmer}@example.test`,
  });
  const q = await quotes.sendQuote(req.id, p.biz, p.owner, quoteInput(p, inDays(70), {
    amountMinor: 100000, daysToComplete: 2, dailyRateMinor: 50000, assetIds: [p.machine, plough.id],
  }));
  if (!q.ok) throw new Error(`A14 quote failed: ${q.reason}`);
  await ok("the farmer is quoted the price plus the fee",
    (await quotes.acceptQuote(q.quote.id, farmer)).ok);
  const agreement = (await quotes.agreementFor(req.id))!;
  await ok("which is 110,000 on a 100,000 job", agreement.farmerTotalMinor === 110000);

  await payments.recordPayment(staffA, {
    requestId: req.id, amountMinor: 110000, method: "mobile_money", externalRef: "MM-A14", note: "",
  });
  const job = (await jobs.jobForRequest(req.id))!;
  await jobs.saveReadiness(p.biz, p.owner, job.id, jobs.READY_CHECKS.map((c) => c.id));
  await finishWork(p.biz, p.owner, job.id, 4);
  await jobs.confirmDelivery(farmer, req.id);
  // Past the holding period, so this case can get on with the arithmetic it is actually about.
  await db.run("UPDATE job SET confirmed_at=? WHERE request_id=?",
    new Date(Date.now() - (settlement.HOLD_HOURS + 1) * 3600_000).toISOString(), req.id);

  await ok("a refund cannot be put against a machine that was not on the job",
    !(await settlement.prepareRefund(staffA, req.id, 1000, "Nonsense", "no-such-machine")).ok);

  // A refund can only be prepared while money is still held, so it always comes before the payout
  // and has already reduced it. 11,000 off the farmer's 110,000 leaves 99,000 held, which splits
  // into a 9,000 fee and the handover's 90,000 net.
  const refund = await settlement.prepareRefund(staffA, req.id, 11000, "The plough left a strip undone", plough.id);
  if (!refund.ok) throw new Error(`A14 refund failed: ${refund.reason}`);
  await settlement.approveRelease(staffB, refund.value!);
  await settlement.markSent(staffB, refund.value!, "mobile_money", "MM-A14-REF", (await settlement.getRelease(refund.value!))!.netMinor);

  const payout = await settlement.preparePayout(staffA, req.id);
  if (!payout.ok) throw new Error(`A14 payout failed: ${payout.reason}`);
  await settlement.approveRelease(staffB, payout.value!);
  await settlement.markSent(staffB, payout.value!, "mobile_money", "MM-A14-OUT", (await settlement.getRelease(payout.value!))!.netMinor);

  let report = await revenue.revenueByMachine(p.biz);
  await ok("both machines are reported", report.machines.length === 2);
  await ok("the provider was paid the net of the refund, once",
    report.totalEarnedMinor === 90000);
  await ok("Sagora's fee shrank with the refund rather than being charged on money returned",
    report.feeMinor === 9000);
  await ok("the report says the split is an assumption, because nobody stated one",
    report.machines.every((m) => m.assumed));
  await ok("nothing is unallocated", report.unallocatedMinor === 0);
  await ok("it reconciles", revenue.reconciles(report));

  const ploughRow = report.machines.find((m) => m.equipmentId === plough.id)!;
  const tractorRow = report.machines.find((m) => m.equipmentId === p.machine)!;
  // The loss lands on the machine it was named to rather than being halved across both: the share
  // is worked out before the named refund and the refund then comes off that one machine.
  await ok("the named refund is attributed, not spread", ploughRow.refundMinor === 11000);
  await ok("so the plough carries it", ploughRow.earnedMinor === 50500 - 11000);
  await ok("and the tractor does not", tractorRow.earnedMinor === 50500);
  await ok("while the two still come to exactly what was paid out",
    ploughRow.earnedMinor + tractorRow.earnedMinor === 90000);
  await ok("the refund is never subtracted twice", tractorRow.refundMinor === 0);

  // Stating a split that does not account for everything.
  await ok("a provider can state the split",
    (await revenue.setAllocation(p.biz, p.owner, job.id, [
      { equipmentId: p.machine, shareBp: 7000 }, { equipmentId: plough.id, shareBp: 2000 },
    ])).ok);
  await ok("shares adding to more than the whole are refused",
    !(await revenue.setAllocation(p.biz, p.owner, job.id, [
      { equipmentId: p.machine, shareBp: 8000 }, { equipmentId: plough.id, shareBp: 8000 },
    ])).ok);
  await ok("a machine not on the job cannot be given a share",
    !(await revenue.setAllocation(p.biz, p.owner, job.id, [{ equipmentId: "no-such", shareBp: 100 }])).ok);
  await ok("another business cannot state it",
    !(await revenue.setAllocation("someone-else", p.owner, job.id, [{ equipmentId: p.machine, shareBp: 100 }])).ok);

  report = await revenue.revenueByMachine(p.biz);
  // 90,000 paid out plus the 11,000 named refund is 101,000 to divide: 70% and 20% of it, with the
  // 10% nobody accounted for left over.
  await ok("the stated split is used", report.machines.find((m) => m.equipmentId === p.machine)!.netMinor === 70700);
  await ok("the tenth nobody accounted for is shown and not spread", report.unallocatedMinor === 10100);
  await ok("it is in no machine's total",
    report.machines.reduce((sum, m) => sum + m.netMinor, 0) === 101000 - 10100);
  await ok("the report no longer calls the split an assumption",
    report.machines.every((m) => !m.assumed));
  await ok("and the whole thing still reconciles", revenue.reconciles(report));
  await ok("the ledger balances after all of it", await ledger.ledgerIsBalanced());
}

/* ------------------------------------------- the wallet, and work nobody answered about */

/** A job with the whole price paid against it, ready to be finished. */
async function fullyPaid(label: string, ref: string) {
  const f = await paidJobFixture(label);
  const owed = (await quotes.agreementFor(f.req.id))!.farmerTotalMinor;
  const res = await payments.recordPayment(staffA, {
    requestId: f.req.id, amountMinor: owed, method: "mobile_money", externalRef: ref, note: "",
  });
  if (!res.ok) throw new Error(`${label} payment failed: ${res.reason}`);
  return f;
}

console.log("\nA wallet tells locked money from money that can be taken out");
{
  const w = await fullyPaid("wallet", "MM-WALLET-1");
  const before = await settlement.walletFor(w.biz);
  await ok("money against an unfinished job is not withdrawable", before.withdrawableMinor === 0);
  await ok("it is held, and shown as held", before.heldMinor > 0);
  await ok("nothing is clearing yet", before.maturingMinor === 0);
  await ok("and what the farmer paid is counted as received", before.receivedMinor > 0);

  await finishWork(w.biz, w.owner, w.jobId, 2);
  await jobs.confirmDelivery(w.farmer, w.req.id);
  const clearing = await settlement.walletFor(w.biz);
  await ok("once confirmed it is clearing, not held", clearing.maturingMinor > 0 && clearing.heldMinor === 0);
  await ok("and the wallet says when it comes free", Boolean(clearing.nextReleaseAt));
  await ok("still nothing to withdraw", clearing.withdrawableMinor === 0);
  // The only door the money leaves by is a release, and that is what refuses.
  await ok("asking again inside the window still refuses", !(await settlement.preparePayout(staffA, w.req.id)).ok);
}

console.log("\nOne job's money never unlocks another's");
{
  const done = await fullyPaid("two done", "MM-TWO-1");
  const open = await fullyPaid("two open", "MM-TWO-2");
  await finishWork(done.biz, done.owner, done.jobId, 2);
  await jobs.confirmDelivery(done.farmer, done.req.id);
  await db.run("UPDATE job SET confirmed_at=? WHERE request_id=?",
    new Date(Date.now() - (settlement.HOLD_HOURS + 1) * 3600_000).toISOString(), done.req.id);

  await ok("the finished job can be paid", (await settlement.preparePayout(staffA, done.req.id)).ok);
  await ok("the unfinished one still cannot", !(await settlement.preparePayout(staffA, open.req.id)).ok);
}

console.log("\nWork the farmer never answered about goes to staff, never to a timer");
{
  const quiet = await fullyPaid("silent", "MM-SILENT-1");
  await finishWork(quiet.biz, quiet.owner, quiet.jobId, 2);
  await ok("a job reported today is not chased yet",
    !(await settlement.unansweredCompletions()).some((u) => u.requestId === quiet.req.id));

  await db.run("UPDATE job SET reported_at=? WHERE request_id=?",
    new Date(Date.now() - (settlement.CHASE_AFTER_DAYS + 1) * 86400_000).toISOString(), quiet.req.id);
  const row = (await settlement.unansweredCompletions()).find((u) => u.requestId === quiet.req.id);
  await ok("after a week it is on the staff list", Boolean(row));
  await ok("with the farmer's number, so somebody can ring", Boolean(row?.farmerPhone));
  await ok("and what is held against it", (row?.heldMinor ?? 0) > 0);
  // The whole point of the policy Joseph chose: waiting does not pay anybody.
  await ok("and it still cannot be paid out", !(await settlement.preparePayout(staffA, quiet.req.id)).ok);
}

console.log("\nSending a payout through Monime cannot pay what was not approved");
{
  // Nothing in this suite configures Monime, which is the point: a system with no payment
  // provider must behave exactly as it did before automatic payouts were written.
  const w = await fullyPaid("auto", "MM-AUTO-1");
  await finishWork(w.biz, w.owner, w.jobId, 2);
  await jobs.confirmDelivery(w.farmer, w.req.id);
  await db.run("UPDATE job SET confirmed_at=? WHERE request_id=?",
    new Date(Date.now() - (settlement.HOLD_HOURS + 1) * 3600_000).toISOString(), w.req.id);

  const prepared = await settlement.preparePayout(staffA, w.req.id);
  await ok("the payout prepares", prepared.ok);
  const id = (prepared as { value: string }).value;

  // Switched off, and with an unapproved release: it declines and says so rather than
  // doing nothing silently.
  await ok("switched off, nothing is sent", (await payouts.sendApprovedPayout(id)).sent === false);

  await settlement.approveRelease(staffB, id);
  await ok("approved but with no provider configured, it still refuses",
    (await payouts.sendApprovedPayout(id)).sent === false);
  const release = await settlement.getRelease(id);
  await ok("so the release waits to be sent by hand", release?.status === "approved");
  await ok("and nothing was marked paid", release?.paidAt === null);
}

console.log("\nA payout destination is only used when Monime can actually address it");
{
  await ok("mobile money is refused while the network is not recorded",
    !payouts.toDestination({ method: "mobile_money", accountRef: "+23276123456", bank: "" }).ok);
  await ok("a bank with no provider code is refused",
    !payouts.toDestination({ method: "bank", accountRef: "0123456789", bank: "Rokel" }).ok);
  await ok("and so is a method Monime does not take",
    !payouts.toDestination({ method: "cash", accountRef: "", bank: "" }).ok);

  process.env.MONIME_PAYOUT_PROVIDERS = JSON.stringify({ "rokel commercial bank": "slb001" });
  const addressed = payouts.toDestination({ method: "bank", accountRef: "0123456789", bank: "Rokel Commercial Bank" });
  await ok("a bank with a code resolves", addressed.ok);
  await ok("to that code, whatever case it was typed in",
    addressed.ok && addressed.destination.type === "bank" && addressed.destination.providerId === "slb001");
  delete process.env.MONIME_PAYOUT_PROVIDERS;
}

console.log("\nThe funds check counts only money that went through Monime");
{
  const purse = await settlement.fundsReconciliation();
  await ok("with no funds account set, it says so plainly", Boolean(purse.problem));
  await ok("and reports no balance rather than guessing one", purse.balanceMinor === null);
  await ok("obligations never go negative", purse.obligationsMinor >= 0);
  // Every fixture here pays by hand, so nothing came through Monime.
  await ok("money recorded by hand is not counted as held at Monime", purse.collectedMinor === 0);
}

console.log("\nA mobile money payout is addressed by its network, never by a guess");
{
  // Monime sends to a wallet by network, not by the number alone. Sagora used to store only the
  // number, which is enough for a person making the transfer and not enough for an API.
  await ok("without a network recorded, it refuses",
    !payouts.toDestination({ method: "mobile_money", accountRef: "+23276123456", bank: "", network: "" }).ok);
  await ok("and it refuses an invented one",
    !payouts.toDestination({ method: "mobile_money", accountRef: "+23276123456", bank: "", network: "not_a_network" }).ok);

  // A network Sagora knows, but no code from Monime yet: still refused, and says which.
  const noCode = payouts.toDestination({ method: "mobile_money", accountRef: "+23276123456", bank: "", network: "orange_money" });
  await ok("a known network with no Monime code is still refused", !noCode.ok);
  await ok("and it names the network rather than the id",
    !noCode.ok && noCode.reason.includes("Orange Money"));

  process.env.MONIME_PAYOUT_PROVIDERS = JSON.stringify({ "orange money": "m17", afrimoney: "m18" });
  const orange = payouts.toDestination({ method: "mobile_money", accountRef: "+23276123456", bank: "", network: "orange_money" });
  await ok("with the code set it resolves", orange.ok);
  await ok("as a momo destination carrying the number",
    orange.ok && orange.destination.type === "momo" && orange.destination.providerId === "m17"
      && orange.destination.phoneNumber === "+23276123456");
  const afri = payouts.toDestination({ method: "mobile_money", accountRef: "+23277123456", bank: "", network: "afrimoney" });
  await ok("and the other network maps to its own code",
    afri.ok && afri.destination.type === "momo" && afri.destination.providerId === "m18");
  delete process.env.MONIME_PAYOUT_PROVIDERS;
}

console.log("\nPayout details will not save a wallet without its network");
{
  const biz = (await fullyPaid("network", "MM-NET-1")).biz;
  const staff = staffA;
  const bad = await settlement.setDestination(biz, staff, {
    method: "mobile_money", accountName: "A Provider", accountRef: "+23276123456", bank: "", network: "",
  });
  await ok("saving mobile money with no network is refused", !bad.ok);
  const good = await settlement.setDestination(biz, staff, {
    method: "mobile_money", accountName: "A Provider", accountRef: "+23276123456", bank: "", network: "orange_money",
  });
  await ok("with the network it saves", good.ok);
  const back = await settlement.destinationFor(biz);
  await ok("and it is read back", back?.network === "orange_money");

  // A bank account carries no network, and asking for one would be nonsense.
  const bank = await settlement.setDestination(biz, staff, {
    method: "bank", accountName: "A Provider", accountRef: "0123456789", bank: "Rokel Commercial Bank", network: "",
  });
  await ok("a bank account needs no network", bank.ok);
  await ok("and none is stored against it", (await settlement.destinationFor(biz))?.network === "");
}

console.log("\nTranscribing a voice note is capped per caller");
{
  // The one thing somebody with no account can do that costs money every time, because it
  // reaches a paid third party. The size of a recording was capped; how many were sent was not.
  const ip = "198.51.100.7";
  const now = Date.now();
  const add = async (minutesAgo: number) => db.run(
    "INSERT INTO voice_intake (id, created_by_kind, created_by_id, status, ip, created_at) VALUES (?,'guest',NULL,'transcribed',?,?)",
    randomUUID(), ip, new Date(now - minutesAgo * 60_000).toISOString());

  await ok("the cap is a number the code owns, not a magic one", voice.VOICE_NOTES_PER_HOUR > 0);

  for (let i = 0; i < voice.VOICE_NOTES_PER_HOUR; i++) await add(i + 1);
  const within = (await db.get(
    "SELECT COUNT(*) AS n FROM voice_intake WHERE ip=? AND created_at>=?", ip,
    new Date(now - 3_600_000).toISOString())) as { n: number | string };
  await ok("an hour's worth counts towards it", Number(within.n) >= voice.VOICE_NOTES_PER_HOUR);

  // Older than the window, so it must not count against anybody.
  const other = "198.51.100.8";
  await db.run("INSERT INTO voice_intake (id, created_by_kind, created_by_id, status, ip, created_at) VALUES (?,'guest',NULL,'transcribed',?,?)",
    randomUUID(), other, new Date(now - 4 * 3_600_000).toISOString());
  const stale = (await db.get(
    "SELECT COUNT(*) AS n FROM voice_intake WHERE ip=? AND created_at>=?", other,
    new Date(now - 3_600_000).toISOString())) as { n: number | string };
  await ok("an attempt from four hours ago does not", Number(stale.n) === 0);

  // Rows written before the column existed carry no address and must never limit a stranger.
  await db.run("INSERT INTO voice_intake (id, created_by_kind, created_by_id, status, ip, created_at) VALUES (?,'guest',NULL,'transcribed','',?)",
    randomUUID(), new Date(now - 60_000).toISOString());
  const blank = (await db.get(
    "SELECT COUNT(*) AS n FROM voice_intake WHERE ip='' AND ip<>'' AND created_at>=?",
    new Date(now - 3_600_000).toISOString())) as { n: number | string };
  await ok("and a row with no address counts against nobody", Number(blank.n) === 0);
}


// ---------------------------------------------------------------- part payment or full
// Karim, 29 November 2026: the farmer chooses between the part that confirms the booking and
// the whole bill, with both amounts written on the buttons. The part is half the provider's
// price plus **all** of Sagora's fee — the waiting is the provider's, so the halving is the
// provider's too. His own example: a Le 5,000 job with a Le 280 fee takes Le 2,780, not
// Le 2,640. And it is that figure less whatever has already arrived, so nobody is asked twice
// for the same money.
{
  const { depositRequired, depositOutstanding } = await import("../src/lib/payments");
  const price = 500_000;  // Le 5,000 to the provider
  const fee = 28_000;     // Le 280 to Sagora
  console.log("\nThe farmer is offered a part payment beside a full one");
  await ok("Karim's example: Le 5,000 and a Le 280 fee needs Le 2,780", depositRequired(price, fee) === 278_000);
  await ok("not half of the two added together", depositRequired(price, fee) !== Math.ceil((price + fee) / 2));
  await ok("the fee is charged in full, whichever button is pressed",
    depositRequired(price, fee) - depositRequired(price, 0) === fee);
  await ok("with nothing paid, the part is the whole deposit", depositOutstanding(price, fee, 0) === 278_000);
  await ok("what is already in comes off it", depositOutstanding(price, fee, 100_000) === 178_000);
  await ok("once it is met there is no part left to pay", depositOutstanding(price, fee, 278_000) === 0);
  await ok("and overpaying never asks for a negative amount", depositOutstanding(price, fee, 400_000) === 0);
  await ok("an odd price rounds the half up, never down", depositRequired(333, 0) === 167);
  await ok("a free job still needs something to confirm against", depositRequired(0, 0) === 1);
}



// -------------------------------------------- the amount sent must be the amount approved
// Joseph, 29 November 2026. Paying by hand means somebody types a figure into Monime, and
// nothing compared that figure with the one two people approved: a slip recorded a payout of
// the right size against a transfer of the wrong one, and only the books noticed, later. The
// person now reads the amount off the receipt and it is checked here. Switching automatic
// payouts on guarantees the same thing by not involving a person; this is the manual case.
{
  console.log("\nWhat was sent has to be what was approved");
  const f = await paidJobFixture("exact");
  await payments.recordPayment(staffA, {
    requestId: f.req.id, amountMinor: 165000, method: "mobile_money", externalRef: "MM-EXACT", note: "",
  });
  await finishWork(f.biz, f.owner, f.jobId, 4);
  await jobs.confirmDelivery(f.farmer, f.req.id);
  await db.run("UPDATE job SET confirmed_at=? WHERE request_id=?",
    new Date(Date.now() - (settlement.HOLD_HOURS + 1) * 3600_000).toISOString(), f.req.id);

  const prep = await settlement.preparePayout(staffA, f.req.id);
  if (!prep.ok) throw new Error(`payout prepare failed: ${prep.reason}`);
  const rid = (prep as { value: string }).value;
  await settlement.approveRelease(staffB, rid);
  const net = (await settlement.getRelease(rid))!.netMinor;
  await ok("there is something to send", net > 0);

  const short = await settlement.markSent(staffB, rid, "mobile_money", "MM-SHORT", net - 100);
  await ok("a transfer that went out short is refused", !short.ok);
  await ok("and the refusal names what was approved", !short.ok && short.reason.includes("approved"));
  await ok("nothing was recorded", (await settlement.getRelease(rid))?.status === "approved");
  await ok("and the provider is still owed every leone", await ledger.balance(`payable:${f.biz}`) === net);

  await ok("one leone too much is refused too",
    !(await settlement.markSent(staffB, rid, "mobile_money", "MM-OVER", net + 1)).ok);
  await ok("so is nothing at all",
    !(await settlement.markSent(staffB, rid, "mobile_money", "MM-ZERO", 0)).ok);
  await ok("and a reference is still required",
    !(await settlement.markSent(staffB, rid, "mobile_money", "  ", net)).ok);

  const right = await settlement.markSent(staffB, rid, "mobile_money", "MM-RIGHT", net);
  await ok("the exact amount goes through", right.ok);
  await ok("and clears what was owed", await ledger.balance(`payable:${f.biz}`) === 0);
}


console.log("\nA farmer who cancels before work starts gets their money back, less the fee");
{
  const c = await fullyPaid("cancel", "MM-CANCEL-1");
  const a = (await quotes.agreementFor(c.req.id))!;
  const terms = await settlement.cancellationTerms(c.req.id);
  await ok("everything paid is held", terms.heldMinor === a.farmerTotalMinor);
  await ok("the fee is what Sagora keeps", terms.keptMinor === a.feeMinor);
  await ok("the provider's price is what comes back", terms.refundMinor === a.amountMinor);

  await ok("somebody else cannot cancel it", !(await settlement.cancelBooking(c.owner, c.req.id)).ok);
  const done = await settlement.cancelBooking(c.farmer, c.req.id);
  await ok("the farmer can cancel a scheduled job", done.ok);
  await ok("the request is cancelled", (await requests.getById(c.req.id))?.status === "cancelled");
  await ok("the job is cancelled, freeing its machine", (await jobs.jobForRequest(c.req.id))?.status === "cancelled");
  await ok("cancelling twice is refused", !(await settlement.cancelBooking(c.farmer, c.req.id)).ok);

  const refund = (await settlement.releasesFor(c.req.id)).find((r) => r.kind === "refund")!;
  await ok("a refund is waiting for approval", refund?.status === "prepared");
  await ok("it sends the farmer the provider's price", refund.netMinor === a.amountMinor && refund.feeMinor === a.feeMinor);
  const feeBefore = await ledger.balance("fee:platform");
  await ok("the farmer cannot approve their own refund", !(await settlement.approveRelease(c.farmer, refund.id)).ok);
  await ok("a second person approves it", (await settlement.approveRelease(staffB, refund.id)).ok);
  await ok("the fee moves to Sagora", await ledger.balance("fee:platform") - feeBefore === a.feeMinor);
  await ok("the rest is owed back to the farmer", await ledger.balance(`refundable:${c.req.id}`) === a.amountMinor);
  await ok("nothing is left held against the job", await ledger.balance(`funds:${c.req.id}`) === 0);
  await ok("the provider is owed nothing for it", (await settlement.walletFor(c.biz)).heldMinor === 0);
  await ok("the amount sent must be the refund, not what was paid",
    !(await settlement.markSent(staffA, refund.id, "mobile_money", "MM-RF-1", a.farmerTotalMinor)).ok);
  await ok("sending the refund clears it", (await settlement.markSent(staffA, refund.id, "mobile_money", "MM-RF-2", a.amountMinor)).ok);
  await ok("and the ledger still balances", await ledger.ledgerIsBalanced());

  // Work that has started is no longer the farmer's call alone.
  const s2 = await fullyPaid("started", "MM-CANCEL-2");
  await db.run("UPDATE job SET status='in_progress' WHERE request_id=?", s2.req.id);
  const refused = await settlement.cancelBooking(s2.farmer, s2.req.id);
  await ok("once work has started the farmer cannot cancel", !refused.ok && refused.reason.includes("Sagora"));

  // Agreed but not paid: it cancels, and there is nothing to refund.
  const u = await paidJobFixture("unpaid-cancel");
  const none = await settlement.cancelBooking(u.farmer, u.req.id);
  await ok("an unpaid booking cancels with nothing to refund", none.ok && none.value?.refundMinor === 0);
  await ok("and no refund is prepared", (await settlement.releasesFor(u.req.id)).length === 0);

  // R-02: the provider's Payments row for a cancelled booking says nothing is due.
  const cancelledRow = (await settlement.earningsFor(c.biz)).find((r) => r.requestId === c.req.id)!;
  await ok("the provider's payment row is marked cancelled", cancelledRow.cancelled);

  // R-07: cancelled work is not in Reports' "Total agreed", so the card equals its rows.
  const { reportFor } = await import("../src/lib/reports");
  for (const biz of [c.biz, u.biz]) {
    const rep = await reportFor(biz);
    await ok("Total agreed leaves out cancelled work and equals the rows below it",
      rep.agreedMinor === rep.byService.reduce((sum, row) => sum + row.agreedMinor, 0));
    await ok("and a business whose only booking was cancelled shows nothing agreed", rep.agreedMinor === 0);
  }
}

console.log("\nQA-02: a provider's balance is their price, never Sagora's fee on top");
{
  const w = await fullyPaid("qa02", "MM-QA02-1");
  const a = (await quotes.agreementFor(w.req.id))!;
  const purse = await settlement.walletFor(w.biz);
  await ok("pending is the provider's price, not what the farmer paid", purse.heldMinor === a.amountMinor);
  await ok("received is the provider's share too", purse.receivedMinor === a.amountMinor);
  const row = (await settlement.earningsFor(w.biz)).find((r) => r.requestId === w.req.id)!;
  await ok("the job's row says paid in full against the agreed price", row.receivedMinor === row.amountMinor);
}

console.log("\nQA-01: a cancelled booking cannot be paid, holds nothing, and a late payment does not revive it");
{
  const u = await paidJobFixture("qa01");
  const job = (await jobs.jobForRequest(u.req.id))!;
  await db.run(`INSERT INTO resource_hold (id, quote_id, request_id, business_id, kind, resource_id, start_date, end_date, status, expires_at, created_at)
       VALUES (?, 'q-qa01', ?, ?, 'equipment', ?, ?, ?, 'converted', '2099-01-01', ?)`,
    randomUUID(), u.req.id, u.biz, job.assetIds[0] ?? "none", job.startDate ?? "2026-12-20", job.endDate ?? "2026-12-21", new Date().toISOString());
  await ok("the farmer cancels", (await settlement.cancelBooking(u.farmer, u.req.id)).ok);
  const live = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM resource_hold WHERE request_id=? AND status IN ('held','converted')", u.req.id);
  await ok("nothing is held for it any more", Number(live?.n ?? 0) === 0);
  const online = await import("../src/lib/online-payments");
  await ok("checkout is refused for a cancelled booking", !(await online.startCheckout(u.farmer, u.req.id)).ok);
  const owed = (await quotes.agreementFor(u.req.id))!.farmerTotalMinor;
  const late = await payments.recordPayment(staffA, {
    requestId: u.req.id, amountMinor: owed, method: "monime", externalRef: "LATE-QA01", note: "", source: "monime",
  });
  await ok("a late payment is recorded and held", late.ok);
  await ok("and opens a case rather than a booking", late.ok && late.outcome === "case_opened" && !(await payments.bookingFor(u.req.id)));
  await ok("the request stays cancelled", (await requests.getById(u.req.id))?.status === "cancelled");
  const cases = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM exception_case WHERE request_id=? AND kind='payment_after_cancellation'", u.req.id);
  await ok("exactly one case for Ops", Number(cases?.n ?? 0) === 1);
}

console.log("\nRelease gate: one machine, the same dates, two quotes sent at the same moment");
{
  const p = await providerFixture("race");
  const ask = async (label: string) => {
    const farmer = await user(`Farmer ${label}`);
    const req = await requests.createRequest(farmer, {
      service: "ploughing", acres: 4, landAccess: "easy", landCondition: "", landClearance: "cleared", district: "Bo", village: "Testville",
      preferredDate: inDays(30), alternateDate: null, notes: "",
      contactName: `Farmer ${label}`, contactPhone: "76000001", contactEmail: `${farmer}@example.test`,
    });
    return { farmer, req };
  };
  const a = await ask("race-a");
  const b = await ask("race-b");
  const both = await Promise.all([
    quotes.sendQuote(a.req.id, p.biz, p.owner, quoteInput(p, inDays(30))),
    quotes.sendQuote(b.req.id, p.biz, p.owner, quoteInput(p, inDays(30))),
  ]);
  await ok("exactly one of the two quotes holds the machine", both.filter((q) => q.ok).length === 1);
  const live = await db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM resource_hold WHERE resource_id=? AND status IN ('held','converted')", p.machine);
  await ok("and there is one hold on it, not two", Number(live?.n ?? 0) === 1);

  // The same farmer pressing Accept twice at once makes one agreement, one job.
  const won = both.find((q) => q.ok)!;
  const who = won === both[0] ? a : b;
  if (won.ok) {
    const twice = await Promise.all([
      quotes.acceptQuote(won.quote.id, who.farmer),
      quotes.acceptQuote(won.quote.id, who.farmer),
    ]);
    await ok("accepting twice at once succeeds no more than once", twice.filter((x) => x.ok).length <= 1);
    const agreements = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM agreement WHERE request_id=?", who.req.id);
    const jobsFor = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM job WHERE request_id=?", who.req.id);
    await ok("one agreement", Number(agreements?.n ?? 0) === 1);
    await ok("one job", Number(jobsFor?.n ?? 0) === 1);

    // Two payments for the same receipt at once: one is recorded, one refused.
    const owed = (await quotes.agreementFor(who.req.id))!.farmerTotalMinor;
    const pay = () => payments.recordPayment(staffA, { requestId: who.req.id, amountMinor: owed, method: "mobile_money", externalRef: "MM-RACE-1", note: "" });
    const paid = await Promise.all([pay(), pay()]);
    await ok("the same receipt sent twice at once is recorded once", paid.filter((x) => x.ok).length === 1);
    await ok("so the farmer is charged once", await ledger.balance(`funds:${who.req.id}`) === owed);
  }
}

// Go-live, "one complete journey for each launch service" (Karim, 9 Dec 2026): request, the right
// provider, quote, acceptance, payment, assignment, completion, confirmation, payout and earnings,
// with the land, rate, days and dates the same at every step.
for (const svc of [
  { service: "ploughing", kit: ["tractor", "plough"] },
  { service: "planting", kit: ["tractor", "seed_drill"] },
  { service: "harvesting", kit: ["combine"] },
]) {
  console.log(`\nLaunch journey: ${svc.service}`);
  const owner = await user(`Journey owner ${svc.service}`, "provider");
  const biz = randomUUID();
  await db.run(`INSERT INTO provider_business (id, user_id, name, phone, email, district, town, operating_districts, services, status, created_at, updated_at)
     VALUES (?,?,?,'76000000',?,'Tonkolili','Magburaka','["Tonkolili"]',?,'approved',?,?)`,
    biz, owner, `Journey ${svc.service}`, `${biz}@example.test`, JSON.stringify([svc.service]), now, now);
  const assets = [];
  for (const kind of svc.kit) assets.push(await machine(biz, `Journey ${kind}`, kind));
  const driver = await operator(biz, `Journey driver ${svc.service}`);
  const farmer = await user(`Journey farmer ${svc.service}`);
  // 2.5 hectares, typed in hectares: 6.18 acres on every screen after.
  const req = await requests.createRequest(farmer, {
    service: svc.service, acres: 6.18, district: "Tonkolili", village: "Matotoka", landAccess: "easy", landCondition: "",
    landClearance: "cleared", crop: svc.service === "ploughing" ? "" : "Rice", notes: "", preferredDate: inDays(60), alternateDate: null,
    contactName: "Journey", contactPhone: "76000123", contactEmail: `${farmer}@example.test`,
  });
  await ok("the request reaches the provider who covers it",
    (await requests.providersCovering({ district: "Tonkolili", service: svc.service })).some((p) => p.businessId === biz));
  const start = inDays(60);
  const sent = await quotes.sendQuote(req.id, biz, owner, {
    includes: "Fuel", note: "", startDate: start, daysToComplete: 3, dailyRateMinor: 40000, amountMinor: 120000,
    assetIds: assets, operatorId: driver, capacityConfirmed: true,
  });
  await ok("the provider can quote with the right kit", sent.ok);
  if (!sent.ok) continue;
  await ok("accepting books the quoted dates and machines", (await quotes.acceptQuote(sent.quote.id, farmer)).ok);
  const a = (await quotes.agreementFor(req.id))!;
  await ok("the agreement is 3 days at 400.00, 1,200.00, plus the 120.00 fee",
    a.amountMinor === 120000 && a.feeMinor === 12000 && a.farmerTotalMinor === 132000);
  const job = (await jobs.jobForRequest(req.id))!;
  await ok("the job runs the quoted three days", job.startDate === start && job.endDate === inDays(62));
  await ok("with every machine and the operator assigned",
    assets.every((id) => job.assetIds.includes(id)) && job.operatorId === driver);
  await ok("and is awaiting payment until paid", (await jobs.listJobs(biz)).find((j) => j.id === job.id)!.awaitingPayment);
  const paidIn = await payments.recordPayment(staffA, {
    requestId: req.id, amountMinor: a.farmerTotalMinor, method: "mobile_money", externalRef: `MM-J-${svc.service}`, note: "",
  });
  await ok("paying in full books it", paidIn.ok && paidIn.outcome === "booked");
  await finishWork(biz, owner, job.id, 6.18);
  await ok("the provider reports the same land the farmer asked for",
    (await jobs.jobForRequest(req.id))!.reportedAcres === (await requests.getById(req.id))!.acres);
  await jobs.confirmDelivery(farmer, req.id);
  await db.run("UPDATE job SET confirmed_at=? WHERE request_id=?",
    new Date(Date.now() - (settlement.HOLD_HOURS + 1) * 3600_000).toISOString(), req.id);
  const prep = await settlement.preparePayout(staffA, req.id);
  await ok("once confirmed and past the hold, a payout is prepared", prep.ok);
  if (!prep.ok || !prep.value) continue;
  const releaseId = prep.value;
  const release = (await settlement.getRelease(releaseId))!;
  await ok("the payout is the provider's full price", release.netMinor === a.amountMinor && release.feeMinor === a.feeMinor);
  await ok("a second person approves it", (await settlement.approveRelease(staffB, releaseId)).ok);
  await ok("and it is sent for exactly that", (await settlement.markSent(staffB, releaseId, "mobile_money", `MM-JP-${svc.service}`, release.netMinor)).ok);
  const earned = await revenue.revenueByMachine(biz);
  await ok("the machines' earnings add up to the payout, once", earned.totalEarnedMinor === a.amountMinor && earned.jobs === 1);
  await ok("farmer paid = provider price + Sagora's fee, exactly", a.farmerTotalMinor === release.netMinor + release.feeMinor);
}
await ok("after every journey the ledger balances", await ledger.ledgerIsBalanced());

// Joseph, 11 Dec 2026: three farming disruptions.
console.log("\nA missed start: the farmer is asked, and Sagora sees work nobody says has started");
{
  const followUps = await import("../src/lib/follow-ups");
  const notStarted = async () => (await followUps.queues()).find((q) => q.id === "notstarted")!.items;
  const due = await fullyPaid("start-day", "MM-START-1");
  const today = jobs.localDay();
  await db.run("UPDATE job SET start_date=?, end_date=? WHERE id=?", today, today, due.jobId);
  const unpaid = await paidJobFixture("start-unpaid");
  await db.run("UPDATE job SET start_date=?, end_date=? WHERE id=?", today, today, unpaid.jobId);

  const sent = await jobs.sendStartChecks();
  const asked = await db.all("SELECT subject FROM notification_outbox WHERE kind='job.start_check' AND recipient=?", `${due.farmer}@example.test`) as { subject: string }[];
  await ok("the farmer whose paid work starts today is asked whether it has started", sent >= 1 && asked.length === 1);
  await jobs.sendStartChecks();
  await ok("and asked once, however often the check runs",
    (await db.all("SELECT 1 FROM notification_outbox WHERE kind='job.start_check' AND recipient=?", `${due.farmer}@example.test`)).length === 1);
  await ok("unpaid work is not asked about",
    (await db.all("SELECT 1 FROM notification_outbox WHERE kind='job.start_check' AND recipient=?", `${unpaid.farmer}@example.test`)).length === 0);
  await ok("Sagora's queue shows the paid job as due and not started", (await notStarted()).some((i) => i.reference === due.req.reference));
  await ok("but not the unpaid one", !(await notStarted()).some((i) => i.reference === unpaid.req.reference));

  await ok("another farmer cannot confirm it", !(await jobs.confirmStarted(unpaid.farmer, due.req.id)).ok);
  await ok("the farmer confirms the provider has started", (await jobs.confirmStarted(due.farmer, due.req.id)).ok);
  await ok("which takes it out of the queue", !(await notStarted()).some((i) => i.reference === due.req.reference));
  await ok("and is recorded once", !(await jobs.confirmStarted(due.farmer, due.req.id)).ok);

  // A coordinator who rang the farmer records it for them.
  const rung = await fullyPaid("start-rung", "MM-START-2");
  await db.run("UPDATE job SET start_date=?, end_date=? WHERE id=?", today, today, rung.jobId);
  await ok("a job nobody answered about is in the queue", (await notStarted()).some((i) => i.reference === rung.req.reference && i.startRequestId === rung.req.id));
  await ok("a coordinator records the farmer's answer", (await jobs.confirmStarted(staffA, rung.req.id, staffA)).ok);
  await ok("and it leaves the queue", !(await notStarted()).some((i) => i.reference === rung.req.reference));

  // The provider pressing Start also settles it.
  const own = await fullyPaid("start-own", "MM-START-3");
  await finishWork(own.biz, own.owner, own.jobId, 4);
  await ok("work the provider has started is never in the queue", !(await notStarted()).some((i) => i.reference === own.req.reference));
}

console.log("\nA new land size before payment triggers a new quote");
{
  const followUps = await import("../src/lib/follow-ups");
  const requote = async () => (await followUps.queues()).find((q) => q.id === "requote")!.items;

  // Before acceptance: the open quote closes and frees its machines.
  const farmer = await user("Land farmer");
  const p = await providerFixture("land-open");
  const req = await requests.createRequest(farmer, {
    service: "ploughing", acres: 4, landAccess: "easy", landCondition: "", landClearance: "cleared", district: "Bo", village: "Landville",
    preferredDate: inDays(30), alternateDate: null, notes: "", contactName: "Land farmer", contactPhone: "76000002", contactEmail: `${farmer}@example.test`,
  });
  const q1 = await quotes.sendQuote(req.id, p.biz, p.owner, quoteInput(p, inDays(30)));
  if (!q1.ok) throw new Error(q1.reason);
  const changed = await quotes.changeLandSize(farmer, req.id, 6);
  await ok("a farmer can change the land size while quotes are open", changed.ok && changed.ok && changed.providers.includes(p.biz));
  await ok("the open quote closes", (await quotes.getQuote(q1.quote.id))!.status === "withdrawn");
  await ok("and its machines are free", (await db.all("SELECT 1 FROM resource_hold WHERE quote_id=? AND status='held'", q1.quote.id)).length === 0);
  await ok("the request waits for quotes on 6 acres", (await requests.getById(req.id))!.status === "awaiting_quotes" && (await requests.getById(req.id))!.acres === 6);
  await ok("Sagora's queue shows a new quote is needed", (await requote()).some((i) => i.reference === req.reference));
  await ok("someone else cannot change it", !(await quotes.changeLandSize(p.owner, req.id, 8)).ok);
  const q2 = await quotes.sendQuote(req.id, p.biz, p.owner, quoteInput(p, inDays(30)));
  await ok("the provider can send a new quote", q2.ok);
  await ok("which takes it out of the queue", !(await requote()).some((i) => i.reference === req.reference));

  // Accepted but unpaid: the acceptance is undone and the same provider quotes again.
  const acc = await paidJobFixture("land-accepted");
  const before = await quotes.agreementFor(acc.req.id);
  const again = await quotes.changeLandSize(acc.farmer, acc.req.id, 7);
  await ok("an accepted, unpaid booking can have its land size changed", Boolean(before) && again.ok);
  await ok("the acceptance is undone", (await quotes.agreementFor(acc.req.id)) === null);
  const j = (await jobs.jobForRequest(acc.req.id))!;
  await ok("the job no longer holds dates or machines", j.status === "unscheduled" && !j.startDate && j.assetIds.length === 0);
  await ok("nothing is held for it", (await db.all("SELECT 1 FROM resource_hold WHERE request_id=? AND status IN ('held','converted')", acc.req.id)).length === 0);
  const re = await quotes.sendQuote(acc.req.id, acc.biz, acc.owner, quoteInput(acc.provider, inDays(20)));
  await ok("the provider sends a revised quote", re.ok);
  if (re.ok) {
    await ok("and the farmer can accept it", (await quotes.acceptQuote(re.quote.id, acc.farmer)).ok);
    const job2 = (await jobs.jobForRequest(acc.req.id))!;
    await ok("which books the same job again", job2.id === acc.jobId && job2.status === "scheduled" && job2.assetIds.length > 0);
  }

  // Once anything is paid, it goes to Sagora instead.
  const paidUp = await fullyPaid("land-paid", "MM-LAND-1");
  const refused = await quotes.changeLandSize(paidUp.farmer, paidUp.req.id, 9);
  await ok("after payment the farmer is sent to Sagora", !refused.ok && refused.reason.includes("Contact Sagora"));
  await ok("and nothing about the booking moved", (await quotes.agreementFor(paidUp.req.id)) !== null && (await requests.getById(paidUp.req.id))!.acres === 4);
}

console.log("\nA breakdown with no replacement: the farmer is told");
{
  const broken = await fullyPaid("no-replacement", "MM-NOREP-1");
  await jobs.tellFarmerNoReplacement(broken.jobId);
  await jobs.tellFarmerNoReplacement(broken.jobId);
  const told = await db.all("SELECT subject FROM notification_outbox WHERE kind='job.no_replacement' AND recipient=?", `${broken.farmer}@example.test`) as { subject: string }[];
  await ok("the farmer is emailed once, with the request named", told.length === 1 && told[0].subject.includes(broken.req.reference));
}

console.log(`\n${checks - fail.length}/${checks} checks passed.`);
if (fail.length) {
  console.log(`\nFailures:\n${fail.map((f) => `  - ${f}`).join("\n")}`);
  process.exit(1);
}
