import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "./db";
import { audit } from "./business";
import { account, balance, post, reverse } from "./ledger";
import { agreementFor } from "./quotes";
import { jobForRequest } from "./jobs";
import { OWNED_BY } from "./requests";
import { bookingFor } from "./payments";
import { fundsAccount, getFinancialAccount, monimeConfigured } from "./monime";
import { formatAmount } from "./money";

/**
 * Money going out: payouts to providers and refunds to farmers.
 *
 * Brief rules this file enforces:
 *  - "Every money release: one preparer and a different approver. Changing amount or beneficiary
 *    invalidates approval."
 *  - "Keep distinct: work reported vs farmer-confirmed delivery vs disputes vs payout vs refund.
 *    Silence is not consent." — so a payout needs the farmer's confirmation, not a report and a
 *    wait, and a disputed job cannot be paid out at all.
 *  - Corrections by reversal: a release that was wrong is voided by reversing its posting, never
 *    by editing it.
 */

/**
 * How a release splits the money held against a job.
 *
 * Reversed on 23 November 2026 to follow Karim's handover. The fee used to be taken out of the
 * provider's payout, and it is now added to the farmer's total instead (see lib/fee.ts), so the
 * provider receives the price they quoted and Sagora's share comes from the extra the farmer paid.
 * The first-twenty-jobs waiver went with it: there is nothing to waive on the provider's side any
 * more, and the farmer is shown the fee on every quote from the first one.
 *
 * The ledger posting is unchanged, because the identity it relies on still holds:
 * `gross = fee + net`. Only the three numbers differ — gross is now what the farmer paid rather
 * than what the provider quoted.
 *
 * On a partial payment the two shares move together. A farmer who has paid half of 2,200 has paid
 * half the service and half the fee, so a payout prepared against it carries 1,000 to the provider
 * and 100 to Sagora. The fee rounds down, so a rounding remainder always favours the provider.
 */
export type Split = { grossMinor: number; feeMinor: number; netMinor: number };

export function splitHeld(heldMinor: number, agreement: { amountMinor: number; feeMinor: number }): Split {
  const total = agreement.amountMinor + agreement.feeMinor;
  const gross = Math.max(0, Math.min(heldMinor, total));
  if (total <= 0 || gross <= 0) return { grossMinor: gross, feeMinor: 0, netMinor: gross };
  const fee = Math.floor((gross * agreement.feeMinor) / total);
  return { grossMinor: gross, feeMinor: fee, netMinor: gross - fee };
}

/**
 * The mobile money networks a payout can be sent to.
 *
 * The two Sierra Leone networks Monime can address. Stored as the id, shown as the label, and
 * mapped to Monime's own provider code at the point of sending — see lib/monime-payouts.ts.
 * Sagora does not keep Monime's codes in the database, because they are Monime's to change.
 */
export const NETWORKS = [
  { id: "orange_money", label: "Orange Money" },
  { id: "afrimoney", label: "Afrimoney" },
] as const;

export const networkLabel = (id: string) => NETWORKS.find((n) => n.id === id)?.label ?? "";
export const isNetwork = (id: string) => NETWORKS.some((n) => n.id === id);

export type Destination = { method: string; accountName: string; accountRef: string; bank: string; network: string; updatedAt: string };

export async function destinationFor(businessId: string): Promise<Destination | null> {
  const r = await db.get("SELECT * FROM payout_destination WHERE business_id=?", businessId) as
    | { method: string; account_name: string; account_ref: string; bank: string; network: string | null; updated_at: string }
    | undefined;
  return r
    ? { method: r.method, accountName: r.account_name, accountRef: r.account_ref, bank: r.bank,
        network: r.network ?? "", updatedAt: r.updated_at }
    : null;
}

/**
 * Sets where a provider's money goes. The brief's rule — "changing amount or beneficiary
 * invalidates approval" — means an approved payout that has not been sent must go back for
 * approval when the destination changes underneath it.
 */
export async function setDestination(businessId: string, actorId: string, input: Omit<Destination, "updatedAt">): Promise<Outcome> {
  if (!input.accountName.trim()) return { ok: false, reason: "Enter the name on the account." };
  if (!input.accountRef.trim()) return { ok: false, reason: "Enter the number the money should go to." };
  // Monime needs the network named to send to a wallet, and the front of the form asks for it.
  // Checked here too, because this is the only way a row gets written.
  if (input.method === "mobile_money" && !isNetwork(input.network)) {
    return { ok: false, reason: "Choose the mobile money network the number is on." };
  }

  await db.tx(async (t) => {
    const approved = (await t.all("SELECT id, owed_txn FROM release WHERE kind='payout' AND beneficiary=? AND status='approved'", businessId)) as { id: string; owed_txn: string | null }[];
    for (const r of approved) {
      if (r.owed_txn) await reverse(r.owed_txn, "Payout destination changed, approval withdrawn", t);
      await t.run("UPDATE release SET status='prepared', approved_by=NULL, approved_at=NULL, owed_txn=NULL WHERE id=?", r.id);
    }
    await t.run(`INSERT INTO payout_destination (business_id, method, account_name, account_ref, bank, network, updated_by, updated_at)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(business_id) DO UPDATE SET
         method=excluded.method, account_name=excluded.account_name, account_ref=excluded.account_ref,
         bank=excluded.bank, network=excluded.network, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      businessId, input.method, input.accountName.trim(), input.accountRef.trim(), input.bank.trim(),
      input.method === "mobile_money" ? input.network : "", actorId, new Date().toISOString());
  });
  await audit(actorId, "payout.destination", businessId, input.method);
  return { ok: true };
}

/** Every job's money for one provider, for their own payments screen. */
export async function earningsFor(businessId: string): Promise<{
  requestId: string; reference: string; service: string; amountMinor: number; receivedMinor: number;
  jobStatus: string; release: Release | null;
  /** The booking was cancelled: its price is history and nothing more is coming (R-02). */
  cancelled: boolean;
}[]> {
  const rows = await db.all(`SELECT a.request_id, a.amount_minor, a.fee_minor, r.reference, r.service, r.status AS request_status, COALESCE(j.status,'unscheduled') AS job_status,
              (SELECT COALESCE(SUM(l.amount_minor),0) FROM ledger_entry l WHERE l.account = 'funds:' || a.request_id) AS held,
              (SELECT COALESCE(SUM(p.amount_minor),0) FROM payment p WHERE p.request_id = a.request_id) AS received
       FROM agreement a JOIN service_request r ON r.id = a.request_id
       LEFT JOIN job j ON j.request_id = a.request_id
       WHERE a.business_id = ? ORDER BY a.accepted_at DESC`, businessId) as {
      request_id: string; amount_minor: number; fee_minor: number; reference: string; service: string;
      job_status: string; held: number; received: number; request_status: string;
    }[];
  return Promise.all(
    rows.map(async (r) => ({
      requestId: r.request_id,
      reference: r.reference,
      service: r.service,
      amountMinor: Number(r.amount_minor),
      // The provider's share of it, set beside their own price (QA-02): the fee the farmer paid on
      // top is Sagora's, so a fully paid Le4.00 job reads Le4.00 here, not Le4.40.
      receivedMinor: splitHeld(Number(r.received), { amountMinor: Number(r.amount_minor), feeMinor: Number(r.fee_minor) }).netMinor,
      jobStatus: r.job_status,
      cancelled: r.request_status === "cancelled" || r.job_status === "cancelled",
      release: (await releasesFor(r.request_id)).find((x) => x.kind === "payout" && x.status !== "void") ?? null,
    })),
  );
}

export type ReleaseStatus = "prepared" | "approved" | "paid" | "void";

export const RELEASE_STATUS_LABEL: Record<ReleaseStatus, string> = {
  prepared: "Waiting for a second approver",
  approved: "Approved, not yet sent",
  paid: "Sent",
  void: "Cancelled",
};

export type Release = {
  id: string; kind: "payout" | "refund"; requestId: string;
  beneficiary: string; beneficiaryLabel: string;
  grossMinor: number; feeMinor: number; netMinor: number;
  reason: string; status: ReleaseStatus; method: string; externalRef: string;
  preparedBy: string; preparedAt: string; approvedBy: string | null; paidAt: string | null;
};

type Row = {
  id: string; kind: "payout" | "refund"; request_id: string; beneficiary: string;
  beneficiary_label: string; gross_minor: number; fee_minor: number; net_minor: number;
  reason: string; status: ReleaseStatus; method: string; external_ref: string;
  prepared_by: string; prepared_at: string; approved_by: string | null; paid_at: string | null;
  owed_txn: string | null; paid_txn: string | null;
};

const fromRow = (r: Row): Release => ({
  id: r.id, kind: r.kind, requestId: r.request_id, beneficiary: r.beneficiary,
  beneficiaryLabel: r.beneficiary_label, grossMinor: Number(r.gross_minor),
  feeMinor: Number(r.fee_minor), netMinor: Number(r.net_minor), reason: r.reason,
  status: r.status, method: r.method, externalRef: r.external_ref,
  preparedBy: r.prepared_by, preparedAt: r.prepared_at, approvedBy: r.approved_by, paidAt: r.paid_at,
});

export async function getRelease(id: string): Promise<Release | null> {
  const r = await db.get("SELECT * FROM release WHERE id=?", id) as Row | undefined;
  return r ? fromRow(r) : null;
}

export async function releasesFor(requestId: string): Promise<Release[]> {
  const rows = await db.all("SELECT * FROM release WHERE request_id=? ORDER BY prepared_at ASC", requestId) as Row[];
  return rows.map(fromRow);
}

/** The finance queue: everything prepared or approved but not yet sent. */
export async function pendingReleases(): Promise<(Release & { reference: string })[]> {
  const rows = await db.all(`SELECT x.*, r.reference FROM release x JOIN service_request r ON r.id = x.request_id
       WHERE x.status IN ('prepared','approved') ORDER BY x.prepared_at ASC`,) as (Row & { reference: string })[];
  return rows.map((r) => ({ ...fromRow(r), reference: r.reference }));
}

export type Outcome<T = undefined> = { ok: true; value?: T } | { ok: false; reason: string };

/** How many jobs this provider has already been paid out for — the fee waiver counts these. */
export const paidJobCount = async (businessId: string): Promise<number> => {
  const row = (await db.get("SELECT COUNT(*) AS n FROM release WHERE kind='payout' AND status='paid' AND beneficiary=?", businessId)) as { n: number };
  return Number(row.n);
};

/**
 * How long after the farmer confirms the work before the money can leave.
 *
 * Joseph, 25 Nov 2026. Measured from `job.confirmed_at` — the moment the farmer accepted the
 * work — and deliberately not from the provider marking it finished, which is the provider's
 * own say-so and is not the event being waited on. It gives either side a day to raise
 * something that only became obvious afterwards.
 */
export const HOLD_HOURS = 24;

/** When the money against a confirmed job becomes payable, or null if it is not confirmed. */
export function releasableAt(confirmedAt: string | null): string | null {
  if (!confirmedAt) return null;
  const at = Date.parse(confirmedAt);
  return Number.isFinite(at) ? new Date(at + HOLD_HOURS * 3600_000).toISOString() : null;
}

/** Whether the holding period on a confirmed job has run out yet. */
export const holdElapsed = (confirmedAt: string | null, now = new Date()): boolean => {
  const at = releasableAt(confirmedAt);
  return at !== null && now.toISOString() >= at;
};

/**
 * Prepares a payout. The provider gets paid once the farmer has confirmed the work — not when the
 * provider reports it, never while a concern is open, and not until the holding period that
 * starts at the farmer's confirmation has run out.
 */
export async function preparePayout(preparerId: string, requestId: string): Promise<Outcome<string>> {
  const agreement = await agreementFor(requestId);
  if (!agreement) return { ok: false, reason: "There is no agreement on this request." };
  if (!(await bookingFor(requestId))) return { ok: false, reason: "This job was never booked and paid, so there is nothing to pay out." };

  const job = await jobForRequest(requestId);
  if (!job) return { ok: false, reason: "There is no job for this request." };
  if (job.status === "disputed") return { ok: false, reason: "The farmer has raised a concern. Settle that before any payout." };
  if (job.status !== "completed") {
    return { ok: false, reason: "The farmer has not confirmed delivery yet. A reported job is not a confirmed one." };
  }
  // The holding period, read from the clock rather than from a swept column, so it is right the
  // moment it becomes right. Checked here because this is the one door the money leaves by.
  //
  // A dispute Sagora has already decided in the provider's favour does not wait again: the day
  // exists so that a farmer who confirmed too quickly can still speak up, and a farmer who
  // disputed and was heard has had rather more than a day's say. The resolution is the event,
  // not the confirmation it writes.
  const adjudicated = await db.get(
    "SELECT 1 AS yes FROM audit_log WHERE entity_id=? AND action='dispute.release' LIMIT 1", requestId);
  if (!adjudicated && !holdElapsed(job.confirmedAt)) {
    const at = releasableAt(job.confirmedAt);
    return {
      ok: false,
      reason: `The farmer confirmed this work less than ${HOLD_HOURS} hours ago. It can be paid out from ${at?.slice(0, 16).replace("T", " ")} UTC.`,
    };
  }

  const held = await balance(account.funds(requestId));
  if (held <= 0) return { ok: false, reason: "No money is held against this job." };

  const business = (await db.get("SELECT name FROM provider_business WHERE id=?", agreement.businessId)) as
    | { name: string }
    | undefined;

  // The farmer's total, not the provider's price: the fee they paid on top is part of this money
  // and has to leave the funds account too, or it would sit there for ever.
  const { grossMinor: gross, feeMinor: fee, netMinor: net } = splitHeld(held, agreement);
  const id = randomUUID();
  try {
    await db.run(`INSERT INTO release (id, kind, request_id, beneficiary, beneficiary_label, gross_minor, fee_minor, net_minor, prepared_by, prepared_at)
       VALUES (?,'payout',?,?,?,?,?,?,?,?)`, id, requestId, agreement.businessId, business?.name ?? "Provider", gross, fee, net, preparerId, new Date().toISOString());
  } catch {
    return { ok: false, reason: "A payout for this job has already been prepared." };
  }
  await audit(preparerId, "payout.prepared", requestId, String(gross));
  return { ok: true, value: id };
}

/** Prepares a refund to the farmer, up to the money still held against the job. */
export async function prepareRefund(
  preparerId: string, requestId: string, amountMinor: number, reason: string,
  /**
   * The machine this refund is about, when it is about one.
   *
   * "Net of fees and attributable refunds" (A14). A refund caused by the plough that broke and left
   * half the field undone belongs to that plough, and attributing it is the difference between a
   * per-machine report that explains a loss and one that smears it across the fleet. Left out, the
   * refund is the job's and is divided by the same allocation as the earnings.
   */
  equipmentId = "",
): Promise<Outcome<string>> {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return { ok: false, reason: "Enter an amount to refund." };
  if (!reason.trim()) return { ok: false, reason: "Say why this is being refunded." };
  if (equipmentId) {
    // Only a machine actually on the job, so a refund cannot be attributed to equipment that was
    // never there — which would make one machine's report wrong and leave the job's total short.
    const onJob = await db.get(`SELECT 1 AS x FROM job_asset a JOIN job j ON j.id = a.job_id
         WHERE j.request_id=? AND a.equipment_id=?`, requestId, equipmentId);
    if (!onJob) return { ok: false, reason: "That machine was not on this job, so the refund cannot be put against it." };
  }

  const held = await balance(account.funds(requestId));
  if (amountMinor > held) {
    return { ok: false, reason: "That is more than the money still held against this job." };
  }
  // A farmer without an account is refunded by the name and number they gave with the request.
  const farmer = await db.get(`SELECT COALESCE(u.name, r.contact_name) AS name, COALESCE(u.email, NULLIF(r.contact_email, ''), r.contact_phone) AS email
       FROM service_request r LEFT JOIN "user" u ON u.id = r.farmer_id WHERE r.id=?`, requestId) as { name: string; email: string } | undefined;

  const id = randomUUID();
  try {
    await db.run(`INSERT INTO release (id, kind, request_id, beneficiary, beneficiary_label, gross_minor, net_minor, reason, equipment_id, prepared_by, prepared_at)
       VALUES (?,'refund',?,?,?,?,?,?,?,?,?)`, id, requestId, farmer?.email ?? "", farmer?.name ?? "Farmer", amountMinor, amountMinor, reason.trim(), equipmentId, preparerId, new Date().toISOString());
  } catch {
    return { ok: false, reason: "A refund for this job is already in progress." };
  }
  await audit(preparerId, "refund.prepared", requestId, String(amountMinor));
  return { ok: true, value: id };
}

/**
 * The second person signs it off. Approval records who, so "preparer ≠ approver" is enforced on
 * the row rather than trusted to a screen, and the money owed is posted at that moment.
 */
export async function approveRelease(approverId: string, id: string): Promise<Outcome> {
  const release = await getRelease(id);
  if (!release) return { ok: false, reason: "That release no longer exists." };
  if (release.status !== "prepared") return { ok: false, reason: "That release is not waiting for approval." };
  if (release.preparedBy === approverId) {
    return { ok: false, reason: "The person who prepared a release cannot approve it. Someone else must." };
  }

  await db.tx(async (t) => {
    const owed =
      release.kind === "payout"
        ? await post(
            [
              { account: account.funds(release.requestId), amountMinor: -release.grossMinor, memo: "Approved for payout" },
              ...(release.feeMinor > 0 ? [{ account: account.fee, amountMinor: release.feeMinor, memo: "Platform fee" }] : []),
              { account: account.payable(release.beneficiary), amountMinor: release.netMinor, memo: "Owed to provider" },
            ],
            { type: "release", id },
            null,
            t,
          )
        : await post(
            [
              { account: account.funds(release.requestId), amountMinor: -release.grossMinor, memo: "Approved for refund" },
              // A farmer who cancels after paying gets back what they paid less Sagora's service
              // fee (Joseph, 2 Dec 2026), so a cancellation refund carries the fee Sagora keeps.
              ...(release.feeMinor > 0 ? [{ account: account.fee, amountMinor: release.feeMinor, memo: "Service fee kept on cancellation" }] : []),
              { account: account.refundable(release.requestId), amountMinor: release.netMinor, memo: release.reason },
            ],
            { type: "release", id },
            null,
            t,
          );

    const res = await t.run("UPDATE release SET status='approved', approved_by=?, approved_at=?, owed_txn=? WHERE id=? AND status='prepared'", approverId, new Date().toISOString(), owed, id);
    // Somebody else moved it while we were deciding: roll the posting back with it.
    if (res.changes === 0) throw new Error("release changed under us");
  });
  await audit(approverId, `${release.kind}.approved`, release.requestId, String(release.netMinor));
  return { ok: true };
}

/**
 * Changing the amount sends it back for approval. The brief: "changing amount or beneficiary
 * invalidates approval."
 */
export async function reviseAmount(actorId: string, id: string, amountMinor: number): Promise<Outcome> {
  const release = await getRelease(id);
  if (!release) return { ok: false, reason: "That release no longer exists." };
  if (release.status === "paid") return { ok: false, reason: "That has already been sent. Reverse it instead." };
  if (release.status === "void") return { ok: false, reason: "That release was cancelled." };
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return { ok: false, reason: "Enter an amount." };

  // A revised payout is still a slice of the same agreement, so the fee keeps the same proportion
  // the farmer actually paid. A refund's amount is what the farmer gets back; a cancellation
  // refund keeps the fee Sagora holds back on top of it, and any other refund carries none.
  const agreement = release.kind === "payout" ? await agreementFor(release.requestId) : null;
  const kept = release.kind === "refund" ? release.feeMinor : 0;
  const fee = agreement ? splitHeld(amountMinor, agreement).feeMinor : kept;
  const gross = release.kind === "refund" ? amountMinor + kept : amountMinor;
  await db.tx(async (t) => {
    // An approved release already posted what it owes; undo that posting before the amount moves.
    if (release.status === "approved") {
      const row = (await t.get("SELECT owed_txn FROM release WHERE id=?", id)) as { owed_txn: string | null };
      if (row.owed_txn) await reverse(row.owed_txn, "Amount changed, approval withdrawn", t);
    }
    await t.run(`UPDATE release SET gross_minor=?, fee_minor=?, net_minor=?, status='prepared',
         approved_by=NULL, approved_at=NULL, owed_txn=NULL WHERE id=?`, gross, fee, gross - fee, id);
  });
  await audit(actorId, `${release.kind}.revised`, release.requestId, String(amountMinor));
  return { ok: true };
}

/** Records that the money actually left — the transfer reference is the proof. */
/**
 * Records that an approved release has actually left.
 *
 * `sentMinor` is what the person says they sent, and it has to equal what was approved.
 *
 * Paying by hand means somebody types an amount into Monime, and until this asked, nothing
 * compared that amount with the one two people had approved: a slip of a finger recorded a
 * payout of the right size against a transfer of the wrong one, and the books only noticed
 * later, through a provider's balance that would not clear. Now the figure is read off the
 * receipt and checked here, so the approved figure is the sent figure — which is what switching
 * automatic payouts on would guarantee anyway, done for the manual case too.
 *
 * It refuses rather than warns. A mismatch means either the transfer was wrong or the release
 * was, and both of those need a person: revise the amount, have it approved again, and record
 * it then.
 */
export async function markSent(
  actorId: string, id: string, method: string, externalRef: string, sentMinor: number,
): Promise<Outcome> {
  const release = await getRelease(id);
  if (!release) return { ok: false, reason: "That release no longer exists." };
  if (release.status !== "approved") return { ok: false, reason: "That release has not been approved yet." };
  const ref = externalRef.trim();
  if (!ref) return { ok: false, reason: "Enter the transfer reference." };
  if (!Number.isInteger(sentMinor) || sentMinor <= 0) return { ok: false, reason: "Enter the amount you sent, like 1,500.00" };
  if (sentMinor !== release.netMinor) {
    return {
      ok: false,
      reason: `You sent ${formatAmount(sentMinor)} but ${formatAmount(release.netMinor)} was approved. `
        + "Nothing has been recorded. If the transfer was right, change the amount here and have it "
        + "approved again; if the transfer was wrong, put that right first.",
    };
  }

  await db.tx(async (t) => {
    const from = release.kind === "payout" ? account.payable(release.beneficiary) : account.refundable(release.requestId);
    const paid = await post(
      [
        { account: from, amountMinor: -release.netMinor, memo: `Sent ${ref}` },
        { account: account.external(method), amountMinor: release.netMinor, memo: `Sent to ${release.beneficiaryLabel}` },
      ],
      { type: "release", id },
      null,
      t,
    );
    const res = await t.run("UPDATE release SET status='paid', paid_at=?, method=?, external_ref=?, paid_txn=? WHERE id=? AND status='approved'", new Date().toISOString(), method, ref, paid, id);
    if (res.changes === 0) throw new Error("release changed under us");
  });
  await audit(actorId, `${release.kind}.sent`, release.requestId, ref);
  return { ok: true };
}

/** Cancels a release that has not been sent. An approved one has its posting reversed. */
export async function voidRelease(actorId: string, id: string, reason: string): Promise<Outcome> {
  const release = await getRelease(id);
  if (!release) return { ok: false, reason: "That release no longer exists." };
  if (release.status === "paid") return { ok: false, reason: "That has already been sent. Reverse it instead." };
  if (release.status === "void") return { ok: true };

  await db.tx(async (t) => {
    const row = (await t.get("SELECT owed_txn FROM release WHERE id=?", id)) as { owed_txn: string | null };
    if (row.owed_txn) await reverse(row.owed_txn, reason || "Release cancelled", t);
    await t.run("UPDATE release SET status='void', owed_txn=NULL, reason=? WHERE id=?", reason, id);
  });
  await audit(actorId, `${release.kind}.void`, release.requestId, reason);
  return { ok: true };
}

export type Transaction = {
  id: string; reference: string; requestId: string; kind: "payment" | "refund";
  amountMinor: number; at: string; status: string; method: string;
  /** What this money was, from the farmer's side: Deposit, Part payment, Balance, Full payment or Refund. */
  label: string;
  /** The agreed price for the request, and how much of it has been paid in total. Null before a quote is accepted. */
  agreedMinor: number | null; paidMinor: number;
};

/**
 * One farmer's money, as the design's transactions table wants it: an id, a type, an amount, a
 * date and a status. Payments they made and refunds they were sent, newest first.
 */
export async function transactionsFor(farmerId: string, requestId?: string): Promise<Transaction[]> {
  // One farmer account, or one request sent without an account.
  const own = requestId ? "r.id = ?" : "r.farmer_id = ?";
  const key = requestId ?? farmerId;
  const paid = await db.all(`SELECT p.external_ref AS id, r.reference, r.id AS request_id, p.amount_minor, p.recorded_at, p.method
       FROM payment p JOIN service_request r ON r.id = p.request_id WHERE ${own}`, key) as {
      id: string; reference: string; request_id: string; amount_minor: number; recorded_at: string; method: string;
    }[];

  const refunds = await db.all(`SELECT x.id, x.external_ref, r.reference, r.id AS request_id, x.net_minor, x.status, x.method,
              COALESCE(x.paid_at, x.prepared_at) AS at
       FROM release x JOIN service_request r ON r.id = x.request_id
       WHERE x.kind = 'refund' AND x.status <> 'void' AND ${own}`, key) as {
      id: string; external_ref: string; reference: string; request_id: string;
      net_minor: number; status: ReleaseStatus; method: string; at: string;
    }[];

  // What the farmer agreed to pay: the provider's price and Sagora's fee on top. QA-05: this was
  // the provider's price alone, so a farmer who had paid everything was still shown as owing, or
  // a full payment was labelled a part one.
  const agreed = new Map((await db.all(`SELECT a.request_id, a.amount_minor, a.fee_minor FROM agreement a
       JOIN service_request r ON r.id = a.request_id WHERE ${own}`, key) as { request_id: string; amount_minor: number; fee_minor: number }[])
    .map((x) => [x.request_id, Number(x.amount_minor) + Number(x.fee_minor ?? 0)]));
  const paidTotal = new Map<string, number>();
  for (const p of paid) paidTotal.set(p.request_id, (paidTotal.get(p.request_id) ?? 0) + Number(p.amount_minor));

  // Each payment is named by where it left the running total against the agreed price.
  const sofar = new Map<string, number>();
  const labelled = [...paid].sort((x, y) => x.recorded_at.localeCompare(y.recorded_at)).map((p) => {
    const price = agreed.get(p.request_id);
    const before = sofar.get(p.request_id) ?? 0;
    const after = before + Number(p.amount_minor);
    sofar.set(p.request_id, after);
    const label = price === undefined ? "Payment"
      : before === 0 ? (after >= price ? "Full payment" : "Deposit")
      : after >= price ? "Balance" : "Part payment";
    return { p, label };
  });

  const rows: Transaction[] = [
    ...labelled.map(({ p, label }) => ({
      id: p.id, reference: p.reference, requestId: p.request_id, kind: "payment" as const,
      amountMinor: Number(p.amount_minor), at: p.recorded_at, status: "Received", method: p.method, label,
      agreedMinor: agreed.get(p.request_id) ?? null, paidMinor: paidTotal.get(p.request_id) ?? 0,
    })),
    ...refunds.map((r) => ({
      id: r.external_ref || r.id.slice(0, 8).toUpperCase(), reference: r.reference, requestId: r.request_id,
      kind: "refund" as const, amountMinor: -Number(r.net_minor), at: r.at,
      status: r.status === "paid" ? "Sent to you" : "Being processed", method: r.method, label: "Refund",
      agreedMinor: agreed.get(r.request_id) ?? null, paidMinor: paidTotal.get(r.request_id) ?? 0,
    })),
  ];
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}

export type Reconciliation = {
  balanced: boolean;
  heldMinor: number;
  payableMinor: number;
  refundableMinor: number;
  feeMinor: number;
  externalMinor: number;
  heldAfterCompletion: { reference: string; requestId: string; amountMinor: number }[];
  negativeAccounts: { account: string; amountMinor: number }[];
};

/**
 * The finance check: does the ledger still add up, and is any money sitting somewhere it should
 * not be? A balanced ledger with money held against a finished job is still a problem — it means
 * someone has not been paid.
 */
export async function reconcile(): Promise<Reconciliation> {
  const sumLike = async (prefix: string) => {
    const row = (await db.get("SELECT COALESCE(SUM(amount_minor),0) AS total FROM ledger_entry WHERE account LIKE ?", `${prefix}%`)) as { total: number };
    return Number(row.total);
  };

  const held = await db.all(`SELECT r.id, r.reference, SUM(l.amount_minor) AS total
       FROM ledger_entry l JOIN service_request r ON ('funds:' || r.id) = l.account
       JOIN job j ON j.request_id = r.id
       WHERE j.status IN ('completed','cancelled')
       GROUP BY r.id HAVING SUM(l.amount_minor) <> 0`,) as { id: string; reference: string; total: number }[];

  const negative = await db.all(`SELECT account, SUM(amount_minor) AS total FROM ledger_entry
       WHERE account LIKE 'funds:%' OR account LIKE 'payable:%' OR account LIKE 'refundable:%'
       GROUP BY account HAVING SUM(amount_minor) < 0`,) as { account: string; total: number }[];

  return {
    balanced: (await sumLike("")) === 0,
    heldMinor: await sumLike("funds:"),
    payableMinor: await sumLike("payable:"),
    refundableMinor: await sumLike("refundable:"),
    feeMinor: await sumLike("fee:"),
    externalMinor: await sumLike("external:"),
    heldAfterCompletion: held.map((h) => ({ reference: h.reference, requestId: h.id, amountMinor: Number(h.total) })),
    negativeAccounts: negative.map((n) => ({ account: n.account, amountMinor: Number(n.total) })),
  };
}

/**
 * Does the money Monime is holding for Sagora cover what Sagora owes other people?
 *
 * The ledger has always said who is owed what. This answers the other half: whether the balance
 * backing those debts is actually there. Sagora is the debtor — `payable:<businessId>` means
 * "money Sagora owes this provider", not "money the provider holds" — so nothing here changes
 * who owns what. It checks that the promise is funded.
 *
 * Only money that came in through Monime is counted, on both sides. A deposit handed over in
 * cash or sent by bank transfer never entered the funds account, so including it would report a
 * shortfall every time somebody paid by transfer. `expectedMinor` is therefore what Monime
 * collected minus what Monime has sent out of that account, and the live balance should equal it.
 *
 * `shortfallMinor` above zero is the only alarming outcome: more is owed than is held. A
 * difference the other way is ordinary — Sagora's own fee income sits in the same account until
 * it is swept to Main.
 */
export type FundsReconciliation = {
  /** Null when no funds account is configured, which means collections land in Monime's Main. */
  accountId: string | null;
  /** Null when Monime could not be reached, or no account is set. */
  balanceMinor: number | null;
  collectedMinor: number;
  sentMinor: number;
  expectedMinor: number;
  obligationsMinor: number;
  shortfallMinor: number;
  problem: string | null;
};

export async function fundsReconciliation(): Promise<FundsReconciliation> {
  const sumLike = async (prefix: string) => {
    const row = (await db.get("SELECT COALESCE(SUM(amount_minor),0) AS total FROM ledger_entry WHERE account LIKE ?", `${prefix}%`)) as { total: number };
    return Number(row.total);
  };
  const collected = (await db.get("SELECT COALESCE(SUM(amount_minor),0) AS n FROM payment WHERE source='monime'")) as { n: number };
  const sent = (await db.get("SELECT COALESCE(SUM(net_minor),0) AS n FROM release WHERE status='paid' AND method='monime'")) as { n: number };
  const collectedMinor = Number(collected?.n ?? 0);
  const sentMinor = Number(sent?.n ?? 0);
  const expectedMinor = collectedMinor - sentMinor;

  // What Sagora owes other people: held against unfinished jobs, approved and waiting to be
  // sent, and owed back to farmers. Sagora's own fee is not somebody else's money.
  const obligationsMinor = (await sumLike("funds:")) + (await sumLike("payable:")) + (await sumLike("refundable:"));

  const accountId = fundsAccount();
  let balanceMinor: number | null = null;
  let problem: string | null = null;
  if (!accountId) {
    problem = "No funds account is set, so farmers' money is still collected into Monime's main account.";
  } else if (!monimeConfigured()) {
    problem = "Monime is not configured here, so the balance cannot be read.";
  } else {
    try {
      const live = await getFinancialAccount(accountId);
      const value = live.balance?.available?.value;
      if (typeof value === "number") balanceMinor = value;
      else problem = "Monime returned the account without a balance.";
    } catch (err) {
      problem = err instanceof Error ? err.message : "Monime could not be reached.";
    }
  }

  return {
    accountId, balanceMinor, collectedMinor, sentMinor, expectedMinor, obligationsMinor,
    shortfallMinor: balanceMinor === null ? 0 : Math.max(0, obligationsMinor - balanceMinor),
    problem,
  };
}

/* ------------------------------------------------------- provider withdrawals */

export type PayoutRequest = {
  id: string; reference: string; businessId: string; amountMinor: number; requestedAt: string;
  status: "requested" | "closed"; closedAt: string | null;
};

type PayoutRequestRow = {
  id: string; reference: string; business_id: string; amount_minor: number; requested_at: string; status: "requested" | "closed"; closed_at: string | null;
};
const payoutRequest = (r: PayoutRequestRow): PayoutRequest => ({
  id: r.id, reference: r.reference, businessId: r.business_id, amountMinor: r.amount_minor, requestedAt: r.requested_at,
  status: r.status, closedAt: r.closed_at ?? null,
});

/** What Sagora has approved and owes this business right now. */
export const walletBalance = (businessId: string) => balance(account.payable(businessId));

/**
 * The wallet as a provider needs to read it: what is theirs, and what is not theirs yet.
 *
 * Joseph, 25 Nov 2026: "Provider wallets must distinguish actual received funds from locked and
 * withdrawable funds." A single balance could not: money sitting against a job the farmer has
 * not confirmed looked exactly like money a provider could take out today, and the first they
 * heard otherwise was the refusal.
 *
 * Each figure is counted from what actually governs it, not from a status column:
 *
 *  - `withdrawable` is the payable account, which only a release puts money into, and a release
 *    only happens after the farmer confirms and the holding period runs out.
 *  - `held` is money received against jobs that are not finished, not confirmed, or disputed.
 *    It is the provider's to look forward to and nobody's to spend.
 *  - `maturing` is confirmed work still inside its {@link HOLD_HOURS} window, with the hour it
 *    becomes available — the one figure that answers "when", which is what gets asked.
 */
export type Wallet = {
  withdrawableMinor: number;
  heldMinor: number;
  maturingMinor: number;
  /** The earliest moment any maturing money becomes available, if some is. */
  nextReleaseAt: string | null;
  receivedMinor: number;
  withdrawnMinor: number;
};

export async function walletFor(businessId: string): Promise<Wallet> {
  const withdrawableMinor = await walletBalance(businessId);

  // Every job this business has an agreement on, with what is still held against it and where
  // the job has got to. One query: a provider with forty jobs should not make forty.
  const rows = await db.all<{ request_id: string; status: string; confirmed_at: string | null; held: number; amount_minor: number; fee_minor: number }>(
    `SELECT a.request_id, COALESCE(j.status, 'unscheduled') AS status, j.confirmed_at, a.amount_minor, a.fee_minor,
            (SELECT COALESCE(SUM(l.amount_minor), 0) FROM ledger_entry l WHERE l.account = 'funds:' || a.request_id) AS held
       FROM agreement a LEFT JOIN job j ON j.request_id = a.request_id
      WHERE a.business_id = ?`, businessId);

  let heldMinor = 0;
  let maturingMinor = 0;
  let nextReleaseAt: string | null = null;
  let receivedNet = 0;
  for (const r of rows) {
    // QA-02: what the provider is owed is their price, never Sagora's fee on top. SG-1049 showed
    // Le4.40 pending against a Le4.00 price, because the whole of what the farmer paid was counted.
    const share = (gross: number) => splitHeld(gross, { amountMinor: Number(r.amount_minor), feeMinor: Number(r.fee_minor) }).netMinor;
    // A cancelled job's money is the farmer's refund and Sagora's fee; none of it is coming to the provider.
    if (r.status === "cancelled") continue;
    const paid = await db.get<{ n: number }>("SELECT COALESCE(SUM(amount_minor), 0) AS n FROM payment WHERE request_id=?", r.request_id);
    receivedNet += share(Number(paid?.n ?? 0));
    const held = share(Number(r.held));
    if (held <= 0) continue;
    const confirmed = r.status === "completed" && r.confirmed_at;
    if (!confirmed) {
      heldMinor += held;
      continue;
    }
    if (holdElapsed(r.confirmed_at)) {
      // Confirmed, out of its holding period, and nobody has prepared the release yet. It is
      // the provider's, so it reads as held rather than as available: what makes it available
      // is a release, and that is Sagora's to prepare.
      heldMinor += held;
      continue;
    }
    maturingMinor += held;
    const at = releasableAt(r.confirmed_at);
    if (at && (nextReleaseAt === null || at < nextReleaseAt)) nextReleaseAt = at;
  }

  const withdrawn = await db.get<{ n: number }>(
    "SELECT COALESCE(SUM(net_minor), 0) AS n FROM release WHERE kind='payout' AND status='paid' AND beneficiary=?",
    businessId);

  return {
    withdrawableMinor, heldMinor, maturingMinor, nextReleaseAt,
    receivedMinor: receivedNet,
    withdrawnMinor: Number(withdrawn?.n ?? 0),
  };
}

export async function openPayoutRequest(businessId: string): Promise<PayoutRequest | null> {
  const r = await db.get("SELECT * FROM payout_request WHERE business_id=? AND status='requested'", businessId) as PayoutRequestRow | undefined;
  return r ? payoutRequest(r) : null;
}

export async function getPayoutRequest(businessId: string, reference: string): Promise<PayoutRequest | null> {
  const r = await db.get("SELECT * FROM payout_request WHERE business_id=? AND reference=?", businessId, reference) as PayoutRequestRow | undefined;
  return r ? payoutRequest(r) : null;
}

/** The newest payout request, open or closed, for the Payout details window. */
export async function latestPayoutRequest(businessId: string): Promise<PayoutRequest | null> {
  const r = await db.get("SELECT * FROM payout_request WHERE business_id=? ORDER BY requested_at DESC LIMIT 1", businessId) as PayoutRequestRow | undefined;
  return r ? payoutRequest(r) : null;
}

export async function openPayoutRequests(): Promise<(PayoutRequest & { businessName: string })[]> {
  const rows = await db.all(`SELECT p.*, b.name AS business_name FROM payout_request p JOIN provider_business b ON b.id = p.business_id
       WHERE p.status='requested' ORDER BY p.requested_at ASC`) as (PayoutRequestRow & { business_name: string })[];
  return rows.map((r) => ({ ...payoutRequest(r), businessName: r.business_name }));
}

/** Records the ask. Money still only moves through a release with two people on it. */
export async function requestPayout(businessId: string, actorId: string): Promise<Outcome<string>> {
  const amount = await walletBalance(businessId);
  if (amount <= 0) return { ok: false, reason: "You have no balance to withdraw yet." };
  if (!(await destinationFor(businessId))) return { ok: false, reason: "Add your payout details first." };

  const now = new Date();
  const year = now.getUTCFullYear();
  try {
    const reference = await db.tx(async (t) => {
      await t.run("INSERT INTO reference_counter (name, value) VALUES ('payout', 0) ON CONFLICT(name) DO NOTHING");
      await t.run("UPDATE reference_counter SET value = value + 1 WHERE name = 'payout'");
      const row = (await t.get("SELECT value FROM reference_counter WHERE name = 'payout'")) as { value: number };
      const ref = `PO-${year}-${String(row.value).padStart(3, "0")}`;
      await t.run(`INSERT INTO payout_request (id, reference, business_id, amount_minor, requested_by, requested_at) VALUES (?,?,?,?,?,?)`,
        randomUUID(), ref, businessId, amount, actorId, now.toISOString());
      return ref;
    });
    await audit(actorId, "payout.requested", businessId, String(amount));
    return { ok: true, value: reference };
  } catch {
    return { ok: false, reason: "You already have a payout request in progress." };
  }
}

export async function closePayoutRequest(actorId: string, id: string): Promise<boolean> {
  const res = await db.run("UPDATE payout_request SET status='closed', closed_at=? WHERE id=? AND status='requested'", new Date().toISOString(), id);
  if (res.changes) await audit(actorId, "payout.request_closed", id);
  return res.changes > 0;
}

/* ----------------------------------------------------------------- disputes */

export type Dispute = { jobId: string; requestId: string; reference: string; concern: string; businessName: string; amountMinor: number };

export async function openDisputes(): Promise<Dispute[]> {
  const rows = await db.all(`SELECT j.id AS job_id, j.request_id AS request_id, j.concern AS concern, r.reference AS reference,
         b.name AS business_name, a.amount_minor AS amount_minor
       FROM job j JOIN service_request r ON r.id = j.request_id
       JOIN provider_business b ON b.id = j.business_id
       LEFT JOIN agreement a ON a.request_id = j.request_id
       WHERE j.status = 'disputed' ORDER BY j.updated_at ASC`) as {
    job_id: string; request_id: string; concern: string; reference: string; business_name: string; amount_minor: number | null;
  }[];
  return rows.map((r) => ({
    jobId: r.job_id, requestId: r.request_id, reference: r.reference, concern: r.concern, businessName: r.business_name, amountMinor: r.amount_minor ?? 0,
  }));
}

/**
 * Ends a dispute. Neither outcome moves money by itself: siding with the provider lets a payout be
 * prepared, and siding with the farmer prepares a refund, and both still need a second person.
 */
export async function resolveDispute(staffId: string, requestId: string, outcome: "release" | "refund", note: string): Promise<Outcome> {
  if (note.length < 3) return { ok: false, reason: "Say how this was resolved." };
  const job = await jobForRequest(requestId);
  if (!job || job.status !== "disputed") return { ok: false, reason: "That dispute has already been resolved." };

  const now = new Date().toISOString();
  if (outcome === "refund") {
    const held = await balance(account.funds(requestId));
    if (held > 0) {
      const refund = await prepareRefund(staffId, requestId, held, note);
      if (!refund.ok) return refund;
    }
    await db.run("UPDATE job SET status='cancelled', updated_at=? WHERE id=?", now, job.id);
    await db.run("UPDATE service_request SET status='cancelled', updated_at=? WHERE id=?", now, requestId);
    await db.run(`UPDATE resource_hold SET status='released', released_at=?, release_reason='Dispute resolved with a refund'
         WHERE request_id=? AND status IN ('held','converted')`, now, requestId);
  } else {
    await db.run("UPDATE job SET status='completed', confirmed_at=?, updated_at=? WHERE id=?", now, now, job.id);
    await db.run("UPDATE service_request SET status='completed', updated_at=? WHERE id=?", now, requestId);
  }
  await audit(staffId, `dispute.${outcome}`, requestId, note);
  return { ok: true };
}

/* ------------------------------------------------- a farmer cancelling a booking */

/** Job states in which the work has not started, so a farmer may still cancel it themselves. */
export const CANCELLABLE_JOB = ["unscheduled", "scheduled"] as const;

/**
 * What a farmer gets back if they cancel now, from what Sagora holds for the job.
 *
 * Joseph, 2 Dec 2026: a farmer who has paid can cancel and have their money back, but Sagora keeps
 * the service fee it added. The fee is the same share of what was paid as it is of the total, the
 * split a payout would use, so a farmer who paid half gets back half the provider's price.
 */
export async function cancellationTerms(requestId: string): Promise<{ heldMinor: number; refundMinor: number; keptMinor: number }> {
  const held = await balance(account.funds(requestId));
  const agreement = await agreementFor(requestId);
  const split = agreement ? splitHeld(held, agreement) : { grossMinor: held, feeMinor: 0, netMinor: held };
  return { heldMinor: held, refundMinor: split.netMinor, keptMinor: split.feeMinor };
}

/**
 * The farmer cancels a booked request before the work has started.
 *
 * The job and the request close at once, which frees the provider's machines and dates. Whatever
 * was paid becomes a refund prepared for Sagora to approve and send, like every other refund: two
 * people, and the transfer reference recorded. Once work has started it is no longer the farmer's
 * call alone, and the request page says to contact Sagora instead.
 */
export async function cancelBooking(actor: string, requestId: string): Promise<Outcome<{ refundMinor: number; keptMinor: number }>> {
  const req = await db.get(`SELECT status FROM service_request WHERE id=? AND ${OWNED_BY()}`, requestId, actor, actor) as { status: string } | undefined;
  if (!req) return { ok: false, reason: "That request was not found." };
  if (req.status !== "in_progress") return { ok: false, reason: "This booking can no longer be cancelled here." };
  const job = await jobForRequest(requestId);
  if (job && !(CANCELLABLE_JOB as readonly string[]).includes(job.status)) {
    return { ok: false, reason: "The work has already started, so this has to go through Sagora. Contact us and we will sort it out." };
  }

  const terms = await cancellationTerms(requestId);
  const farmer = await db.get(`SELECT COALESCE(u.name, r.contact_name) AS name, COALESCE(u.email, NULLIF(r.contact_email, ''), r.contact_phone) AS email
       FROM service_request r LEFT JOIN "user" u ON u.id = r.farmer_id WHERE r.id=?`, requestId) as { name: string; email: string } | undefined;
  const now = new Date().toISOString();
  try {
    await db.tx(async (t) => {
      const res = await t.run("UPDATE service_request SET status='cancelled', updated_at=? WHERE id=? AND status='in_progress'", now, requestId);
      if (res.changes === 0) throw new Error("request changed under us");
      if (job) await t.run("UPDATE job SET status='cancelled', updated_at=? WHERE id=?", now, job.id);
      // QA-01 (01-03): the machines go back on the market. A hold left 'converted' kept SG-1051 on
      // the machine's Schedule and in the "Free on" check after the booking was cancelled.
      await t.run(`UPDATE resource_hold SET status='released', released_at=?, release_reason='Booking cancelled'
           WHERE request_id=? AND status IN ('held','converted')`, now, requestId);
      if (terms.heldMinor > 0) {
        await t.run(`INSERT INTO release (id, kind, request_id, beneficiary, beneficiary_label, gross_minor, fee_minor, net_minor, reason, prepared_by, prepared_at)
           VALUES (?,'refund',?,?,?,?,?,?,?,?,?)`, randomUUID(), requestId, farmer?.email ?? "", farmer?.name ?? "Farmer",
          terms.heldMinor, terms.keptMinor, terms.refundMinor, "Farmer cancelled before work started. Sagora keeps its service fee.", actor, now);
      }
    });
  } catch {
    return { ok: false, reason: "This booking changed while you were cancelling it. Open it again and check." };
  }
  await audit(actor, "booking.cancelled", requestId, String(terms.refundMinor));
  return { ok: true, value: { refundMinor: terms.refundMinor, keptMinor: terms.keptMinor } };
}

/* --------------------------------------- work the farmer never answered about */

/**
 * How long a farmer has to confirm or object before Sagora chases it.
 *
 * Joseph, 25 Nov 2026, deciding the policy this needed: a person at Sagora decides, and nothing
 * is ever accepted automatically. So this is the age at which a job joins a staff queue — not a
 * deadline after which money moves. A provider waiting on a silent farmer gets somebody ringing
 * round, which is what they actually want; a farmer who is simply busy does not lose their say
 * because a timer ran out.
 */
export const CHASE_AFTER_DAYS = 7;

export type Unanswered = {
  requestId: string; reference: string; businessId: string; businessName: string;
  farmerName: string; farmerPhone: string; farmerEmail: string;
  reportedAt: string; daysWaiting: number; heldMinor: number;
};

/**
 * Jobs a provider said were finished that the farmer has neither confirmed nor objected to.
 *
 * Read from the clock, like every other deadline in Sagora, so the list is right the moment it
 * becomes right rather than after a nightly sweep has been round.
 */
export async function unansweredCompletions(afterDays = CHASE_AFTER_DAYS): Promise<Unanswered[]> {
  const cutoff = new Date(Date.now() - afterDays * 86400_000).toISOString();
  const rows = await db.all<{
    request_id: string; reference: string; business_id: string; business_name: string;
    contact_name: string; contact_phone: string; contact_email: string; reported_at: string; held: number;
  }>(`SELECT j.request_id, r.reference, j.business_id, b.name AS business_name,
             r.contact_name, r.contact_phone, r.contact_email, j.reported_at,
             (SELECT COALESCE(SUM(l.amount_minor), 0) FROM ledger_entry l WHERE l.account = 'funds:' || j.request_id) AS held
        FROM job j
        JOIN service_request r ON r.id = j.request_id
        JOIN provider_business b ON b.id = j.business_id
       WHERE j.status = 'work_reported' AND j.reported_at IS NOT NULL AND j.reported_at <= ?
       ORDER BY j.reported_at ASC`, cutoff);

  return rows.map((r) => ({
    requestId: r.request_id,
    reference: r.reference,
    businessId: r.business_id,
    businessName: r.business_name,
    farmerName: r.contact_name,
    farmerPhone: r.contact_phone,
    farmerEmail: r.contact_email,
    reportedAt: r.reported_at,
    daysWaiting: Math.floor((Date.now() - Date.parse(r.reported_at)) / 86400_000),
    heldMinor: Number(r.held),
  }));
}
