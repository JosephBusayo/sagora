import "server-only";
import { randomUUID } from "node:crypto";
import { db, lockCapacity, type Queries } from "./db";
import { formatAmount } from "./money";
import { audit } from "./business";
import { account, balance, post } from "./ledger";
import { agreementFor, paymentOverdue } from "./quotes";
import { clashesFor, jobForRequest } from "./jobs";
import { getById as getRequest } from "./requests";

/**
 * Phase A payments: money recorded by hand.
 *
 * The brief's plan (§6.3) is manual first, a payment provider second. A coordinator records an
 * external payment — mobile money, bank, cash — with its receipt reference, and it is labelled
 * **manual, not PSP-verified** everywhere it appears. When Monime arrives it becomes a second
 * source behind the same ledger, not a rewrite.
 *
 * The rules this file enforces:
 *  - "Booking is confirmed in one database decision: accepted terms + verified funds + machine,
 *    attachments and operator all free."
 *  - "Duplicate or out-of-order payment events must not duplicate receipts, bookings or payouts."
 *  - "Money arriving after a hold expired / capacity lost → create a 'Payment received, booking
 *    not confirmed' case. Never overbook silently."
 */

/**
 * Karim's answer (11 Nov 2026) to the brief's open deposit question: a booking may confirm on
 * part payment, not only in full. 50% is the threshold he gave. What happens to the balance still
 * owed after that — a deadline, or none — is still open, so there isn't one yet: the balance just
 * stays visible as still owed, exactly like a fully-paid job's balance would if it were ever
 * revised downward. Nothing here claims a deadline that was never agreed.
 */
export const DEPOSIT_POLICY = { percent: 50 };

/**
 * The least that must be held for a booking to confirm.
 *
 * Half the provider's price, plus **all** of Sagora's fee (Karim, 29 November 2026). The split is
 * between the farmer and the provider — it is the provider who waits for the rest of their money
 * — and Sagora's fee is not part of that arrangement, so it is not halved with it. A Le 5,000 job
 * with a Le 280 fee takes Le 2,780 to confirm, not Le 2,640.
 *
 * Always at least 1 minor unit, so a free job still needs something to confirm against.
 */
export const depositRequired = (serviceMinor: number, feeMinor: number): number =>
  Math.max(1, Math.ceil((serviceMinor * DEPOSIT_POLICY.percent) / 100)) + feeMinor;

/**
 * What is still needed to reach the deposit, given what has already arrived. Zero once it is met.
 *
 * The farmer is offered a part payment and a full one side by side, and this is the part: the
 * deposit less whatever is already in. Somebody who has paid a quarter is offered the next
 * quarter, not another half.
 */
export const depositOutstanding = (serviceMinor: number, feeMinor: number, receivedMinor: number): number =>
  Math.max(0, depositRequired(serviceMinor, feeMinor) - receivedMinor);

export const METHODS = [
  { id: "mobile_money", label: "Mobile money" },
  { id: "bank", label: "Bank transfer" },
  { id: "cash", label: "Cash" },
] as const;

/** Online payments arrive through Monime, never from the staff form, so they are not in METHODS. */
const ONLINE: Record<string, string> = { monime: "Monime", monime_test: "Monime (test)" };
export const methodLabel = (id: string) => METHODS.find((m) => m.id === id)?.label ?? ONLINE[id] ?? id;

export type Payment = {
  id: string; requestId: string; amountMinor: number; method: string; externalRef: string;
  source: string; pspVerified: boolean; note: string; recordedAt: string;
};

type PayRow = {
  id: string; request_id: string; amount_minor: number; method: string; external_ref: string;
  source: string; psp_verified: number; note: string; recorded_at: string;
};
const payFrom = (r: PayRow): Payment => ({
  id: r.id, requestId: r.request_id, amountMinor: r.amount_minor, method: r.method,
  externalRef: r.external_ref, source: r.source, pspVerified: r.psp_verified === 1,
  note: r.note, recordedAt: r.recorded_at,
});

export async function paymentsFor(requestId: string): Promise<Payment[]> {
  const rows = await db.all("SELECT * FROM payment WHERE request_id=? ORDER BY recorded_at ASC", requestId) as PayRow[];
  return rows.map(payFrom);
}

/** What has actually been received against this job. */
export const fundsFor = (requestId: string) => balance(account.funds(requestId));

export type Booking = { requestId: string; businessId: string; amountMinor: number; confirmedAt: string };

export async function bookingFor(requestId: string): Promise<Booking | null> {
  const r = await db.get("SELECT * FROM booking WHERE request_id=?", requestId) as
    | { request_id: string; business_id: string; amount_minor: number; confirmed_at: string }
    | undefined;
  return r ? { requestId: r.request_id, businessId: r.business_id, amountMinor: r.amount_minor, confirmedAt: r.confirmed_at } : null;
}

export type Case = { id: string; requestId: string; kind: string; detail: string; status: string; openedAt: string };

export async function openCases(): Promise<(Case & { reference: string })[]> {
  const rows = await db.all(`SELECT c.*, r.reference FROM exception_case c JOIN service_request r ON r.id = c.request_id
       WHERE c.status='open' ORDER BY c.opened_at DESC`,) as (Record<string, string> & { reference: string })[];
  return rows.map((r) => ({
    id: r.id, requestId: r.request_id, kind: r.kind, detail: r.detail, status: r.status,
    openedAt: r.opened_at, reference: r.reference,
  }));
}

async function openCase(t: Queries, requestId: string, kind: string, detail: string) {
  // One open case of a kind per request is enough; a second would just be noise.
  const existing = await t.get("SELECT id FROM exception_case WHERE request_id=? AND kind=? AND status='open'", requestId, kind);
  if (existing) return;
  await t.run("INSERT INTO exception_case (id, request_id, kind, detail, opened_at) VALUES (?,?,?,?,?)", randomUUID(), requestId, kind, detail, new Date().toISOString());
}

export async function resolveCase(id: string, resolution: string): Promise<boolean> {
  const res = await db.run("UPDATE exception_case SET status='resolved', resolved_at=?, resolution=? WHERE id=? AND status='open'", new Date().toISOString(), resolution, id);
  return res.changes > 0;
}

export type RecordInput = {
  requestId: string; amountMinor: number; method: string; externalRef: string; note: string;
  /** "monime" when the payment provider confirmed it; staff entries are "manual". */
  source?: "manual" | "monime";
};
export type RecordResult =
  | { ok: true; outcome: "booked" | "part_paid" | "case_opened"; message: string }
  | { ok: false; reason: string };

/**
 * Records money received and then, in the same transaction, decides whether that confirms the
 * booking. One decision, one transaction: terms agreed, funds sufficient, resources still free.
 */
export async function recordPayment(staffId: string, input: RecordInput): Promise<RecordResult> {
  const request = await getRequest(input.requestId);
  if (!request) return { ok: false, reason: "That request no longer exists." };

  const agreement = await agreementFor(input.requestId);
  if (!agreement) return { ok: false, reason: "No quote has been accepted on this request yet." };
  const verified = input.source === "monime";
  // Staff are stopped from recording more against a booked job. Money the provider confirms has
  // already arrived, so it is recorded whatever happens and the surplus goes to a case.
  if (!verified && await bookingFor(input.requestId)) return { ok: false, reason: "This job is already booked and paid." };

  const job = await jobForRequest(input.requestId);
  if (!job) return { ok: false, reason: "There is no job for this request." };

  const ref = input.externalRef.trim();
  if (!ref) return { ok: false, reason: "Enter the receipt or transaction reference." };

  // Recording the money and deciding the booking are one transaction. Anything else allows a
  // payment to land while the machines are being taken by somebody else.
  const outcome = await db.tx<RecordResult>(async (t) => {
    // Booking on payment checks the machines are still free, so it waits its turn like a quote.
    await lockCapacity(t);
    // The receipt reference is unique, so recording the same payment twice is refused here
    // rather than quietly doubling the money.
    try {
      await t.run(`INSERT INTO payment (id, request_id, amount_minor, method, external_ref, source, psp_verified, note, recorded_by, recorded_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)`, randomUUID(), input.requestId, input.amountMinor, input.method, ref, verified ? "monime" : "manual", verified ? 1 : 0,
        input.note, staffId, new Date().toISOString());
    } catch {
      // A duplicate reference: nothing else has been written, so there is nothing to undo.
      return { ok: false, reason: `A payment with reference "${ref}" has already been recorded.` };
    }

    // Money moves from outside Sagora into funds held against this job.
    await post(
      [
        { account: account.external(input.method), amountMinor: -input.amountMinor, memo: `Received ${ref}` },
        { account: account.funds(input.requestId), amountMinor: input.amountMinor, memo: `Payment for ${request.reference}` },
      ],
      { type: "request", id: input.requestId },
      null,
      t,
    );

    const held = await balance(account.funds(input.requestId), t);
    if (await t.get("SELECT 1 AS x FROM booking WHERE request_id=?", input.requestId)) {
      await openCase(t, input.requestId, "payment_after_booking", `${formatAmount(input.amountMinor)} arrived after the job was already paid and booked.`);
      return { ok: true, outcome: "case_opened", message: "This job was already paid. The extra money is held and a case has been opened." };
    }
    // QA-01 (01-05): money that lands after the farmer cancelled — a Monime callback arriving late,
    // say — is kept and held, and never brings the booking back. Ops get one case to refund it.
    const cancelled = await t.get(`SELECT 1 AS x FROM service_request r LEFT JOIN job j ON j.request_id = r.id
         WHERE r.id=? AND (r.status='cancelled' OR j.status='cancelled')`, input.requestId);
    if (cancelled) {
      await openCase(t, input.requestId, "payment_after_cancellation",
        `${formatAmount(input.amountMinor)} arrived after the booking was cancelled.`);
      return {
        ok: true,
        outcome: "case_opened",
        message: "The money is recorded and held, but this booking was cancelled, so it is not booked again. A case has been opened to refund it.",
      };
    }
    if (held > agreement.farmerTotalMinor) {
      await openCase(t, input.requestId, "overpaid", `${formatAmount(held)} received against ${formatAmount(agreement.farmerTotalMinor)} agreed.`);
    }
    // Half the provider's price and the whole of Sagora's fee: the half is what the provider
    // agrees to wait for, and the fee is not theirs to wait for.
    const required = depositRequired(agreement.amountMinor, agreement.feeMinor);
    if (held < required) {
      return {
        ok: true,
        outcome: "part_paid",
        message: `Recorded. ${formatAmount(held)} of ${formatAmount(agreement.farmerTotalMinor)} received; the booking is not confirmed yet (${formatAmount(required)} needed).`,
      };
    }

    // A10: "money arriving after the hold has expired, or after capacity has been lost, must go to
    // resolution rather than confirming a booking that cannot happen."
    //
    // Checked before the deposit test and ahead of the schedule test, because this is a different
    // problem with a different answer. The other cases are "we cannot book this yet"; this one is
    // "the reservation behind this price is gone", and the farmer has to be told that the dates
    // they paid for are no longer theirs rather than left to find out on the day.
    //
    // The money is kept and held either way. Refusing it would be worse: it has already left the
    // farmer's account, and a payment Sagora will not acknowledge is a payment nobody can trace.
    if (agreement.lapsedAt !== "" || paymentOverdue(agreement)) {
      const why = agreement.lapsedAt !== ""
        ? agreement.lapsedReason || "The reservation had already been released."
        : `The payment window closed on ${agreement.payBy.slice(0, 10)}.`;
      await openCase(t, input.requestId, "payment_after_hold_expired",
        `${formatAmount(input.amountMinor)} arrived after the reservation lapsed. ${why}`);
      return {
        ok: true,
        outcome: "case_opened",
        message: "The money is recorded and held, but the equipment was released when the payment " +
          "window closed, so this is not booked. A case has been opened to agree new dates or refund it.",
      };
    }

    // Enough to book (the brief's "verified funds" — at least the deposit threshold, see
    // DEPOSIT_POLICY). The booking also needs the machines to still be free for these dates.
    if (!job.startDate || !job.endDate || job.assetIds.length === 0) {
      await openCase(t, input.requestId, "payment_received_booking_not_confirmed", "Enough received, but the work is not scheduled yet.");
      return {
        ok: true,
        outcome: "case_opened",
        message: "Enough has been received, but this job has no dates or equipment yet, so it is not booked. A case has been opened.",
      };
    }

    for (const assetId of job.assetIds) {
      // The job's own padded span, so a booking is never confirmed onto a day the machine spends
      // on the road. Pre-028 jobs have no padded span and fall back to the work dates.
      const clash = (await clashesFor(assetId, job.blockFrom ?? job.startDate, job.blockTo ?? job.endDate, job.id, t))[0];
      if (clash) {
        await openCase(
          t,
          input.requestId,
          "payment_received_booking_not_confirmed",
          `Enough received, but some of the equipment is now committed to ${clash.reference} for these dates.`,
        );
        return {
          ok: true,
          outcome: "case_opened",
          message: `Enough has been received, but some of the equipment is now committed to ${clash.reference}. The money is held and a case has been opened; nothing was overbooked.`,
        };
      }
    }

    await t.run("INSERT INTO booking (id, request_id, job_id, business_id, amount_minor, confirmed_at, confirmed_by) VALUES (?,?,?,?,?,?,?)", randomUUID(), input.requestId, job.id, agreement.businessId, agreement.amountMinor, new Date().toISOString(), staffId);
    return { ok: true, outcome: "booked", message: "Enough received and booked. The equipment is confirmed for those dates." };
  });

  // The audit trail is written after the decision has actually committed.
  if (!outcome.ok) return outcome;
  if (outcome.outcome === "part_paid") {
    await audit(staffId, "payment.recorded", input.requestId, `${input.amountMinor} of ${agreement.farmerTotalMinor}`);
  } else if (outcome.outcome === "case_opened") {
    await audit(staffId, "payment.case_opened", input.requestId, outcome.message);
  } else {
    await audit(staffId, "booking.confirmed", input.requestId, String(agreement.amountMinor));
  }
  return outcome;
}

/**
 * Agreements with money still owed, for the staff payments screen.
 *
 * Both figures, because they are different amounts and the screen needs both: `amountMinor` is
 * what the provider is owed, `farmerTotalMinor` is what the farmer actually has to pay — Sagora's
 * fee is added on top of the price rather than taken out of it (Karim, 23 November 2026). What is
 * still to collect is measured against the farmer's total, which is what recordPayment books
 * against.
 */
export async function awaitingPayment(): Promise<{
  requestId: string; reference: string; businessName: string; amountMinor: number; feeMinor: number;
  farmerTotalMinor: number; receivedMinor: number; booked: boolean;
}[]> {
  const rows = await db.all(`SELECT a.request_id, a.amount_minor, a.fee_minor, r.reference, b.name AS business_name
       FROM agreement a JOIN service_request r ON r.id = a.request_id
       JOIN provider_business b ON b.id = a.business_id
       ORDER BY a.accepted_at DESC`,) as
    { request_id: string; amount_minor: number; fee_minor: number; reference: string; business_name: string }[];
  return Promise.all(
    rows.map(async (r) => ({
      requestId: r.request_id,
      reference: r.reference,
      businessName: r.business_name,
      amountMinor: Number(r.amount_minor),
      feeMinor: Number(r.fee_minor),
      farmerTotalMinor: Number(r.amount_minor) + Number(r.fee_minor),
      receivedMinor: await fundsFor(r.request_id),
      booked: Boolean(await bookingFor(r.request_id)),
    })),
  );
}
