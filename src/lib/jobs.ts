import "server-only";
import { randomUUID } from "node:crypto";
import { db, lockCapacity, type Queries } from "./db";
import { blockWindow, clashesFor as holdClashes, moveConverted, travelDays, type Requested } from "./holds";
import { audit } from "./business";
import { getAsset, unavailableReason } from "./equipment";
import { OWNED_BY, getById as getRequest, nextReference } from "./requests";
import { canPower, isSelfContainedFor, kindLabelOf, kitFor } from "./catalogue";
import { ZONE } from "./zone";

/**
 * A job is the work itself: an accepted agreement, scheduled, with specific machines and a
 * named operator committed to it.
 *
 * Rules this file exists to enforce:
 *  - "Overlapping commitments must fail." One plough cannot be on two jobs at once. The check
 *    is done inside the transaction that writes the commitment, so two providers scheduling at
 *    the same moment cannot both win.
 *  - "Work reported vs farmer-confirmed delivery" are different things, and **silence is not
 *    consent**: a job only becomes complete when the farmer says so.
 *  - A blocking fault flags the job without erasing the commitment: the machine stays assigned
 *    and the job is marked at risk, so nobody silently loses the plan.
 *
 * NOT a booking. The brief's booking decision also needs verified funds, which arrive with
 * payments in stage 4. Until then a scheduled job carries no money guarantee and says so.
 */

export type JobStatus = "unscheduled" | "scheduled" | "in_progress" | "work_reported" | "completed" | "disputed" | "cancelled";

/** Specific states, never a bare "Pending" (brief rule). */
/**
 * True while a Sagora job has no confirmed booking: the farmer accepted but has not paid what the
 * payment rule asks for. A private job has no farmer payment to wait for.
 *
 * Such a job is provisional. It holds its machines, but it is not "Scheduled", it cannot be
 * dispatched and its work cannot be reported (R-02, 9 Dec 2026).
 */
const AWAITING_PAYMENT_SQL = (j = "j.") => `(${j}request_id IN (SELECT id FROM service_request WHERE private_to IS NULL)
  AND NOT EXISTS (SELECT 1 FROM booking b WHERE b.request_id = ${j}request_id))`;

export const AWAITING_PAYMENT_LABEL = "Awaiting payment";
export const NOT_PAID_BLOCKER = "The farmer has not paid yet, so this booking is not confirmed.";

export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  unscheduled: "Not scheduled yet",
  scheduled: "Scheduled",
  in_progress: "Work started",
  work_reported: "Awaiting farmer confirmation",
  completed: "Confirmed by the farmer",
  disputed: "Farmer raised a concern",
  cancelled: "Cancelled",
};

/**
 * What must be true before equipment leaves for the farm (UC12). Every item is ticked by a person;
 * none is assumed from an empty calendar or an old inspection.
 */
export const READY_CHECKS = [
  { id: "field", label: "The field and crop are ready for the work" },
  { id: "access", label: "Access to the farm is confirmed" },
  { id: "transport", label: "Transport for the equipment is arranged" },
  { id: "operator", label: "The operator is confirmed for these dates" },
  { id: "farmer", label: "The farmer knows the date and arrangements" },
] as const;

export type ReadyCheck = (typeof READY_CHECKS)[number]["id"];

/** The states where a machine is still spoken for, so a second job may not take it. */
const HOLDING: JobStatus[] = ["scheduled", "in_progress", "work_reported"];

export type Job = {
  id: string; requestId: string; businessId: string; status: JobStatus;
  startDate: string | null; endDate: string | null; operatorId: string | null;
  workNote: string; reportedAcres: number | null; reportedAt: string | null;
  confirmedAt: string | null; concern: string; assetIds: string[];
  readyChecks: ReadyCheck[]; readyAt: string | null; mobilisedAt: string | null; startedAt: string | null;
  /** The farmer (or a coordinator for them) said the provider has started. Empty until then. */
  startConfirmedAt: string;
  /**
   * The wider span this job makes the machines unavailable for: the work dates plus travel each
   * side. Equal to the work dates on jobs written before migration 028.
   */
  blockFrom: string | null; blockTo: string | null;
};

type Row = {
  id: string; request_id: string; business_id: string; status: JobStatus;
  start_date: string | null; end_date: string | null; operator_id: string | null;
  work_note: string; reported_acres: number | null; reported_at: string | null;
  confirmed_at: string | null; concern: string;
  ready_checks?: string; ready_at?: string | null; mobilised_at?: string | null; started_at?: string | null;
  start_confirmed_at?: string | null;
  block_from?: string | null; block_to?: string | null;
};

async function fromRow(r: Row): Promise<Job> {
  const ids = await db.all("SELECT equipment_id FROM job_asset WHERE job_id=?", r.id) as { equipment_id: string }[];
  return {
    id: r.id, requestId: r.request_id, businessId: r.business_id, status: r.status,
    startDate: r.start_date, endDate: r.end_date, operatorId: r.operator_id,
    workNote: r.work_note, reportedAcres: r.reported_acres, reportedAt: r.reported_at,
    confirmedAt: r.confirmed_at, concern: r.concern, assetIds: ids.map((i) => i.equipment_id),
    readyChecks: (r.ready_checks ?? "").split(",").filter((c): c is ReadyCheck => READY_CHECKS.some((x) => x.id === c)),
    readyAt: r.ready_at ?? null, mobilisedAt: r.mobilised_at ?? null, startedAt: r.started_at ?? null,
    startConfirmedAt: r.start_confirmed_at ?? "",
    blockFrom: r.block_from ?? r.start_date, blockTo: r.block_to ?? r.end_date,
  };
}

/** Created the moment a quote is accepted, so the work exists before anyone schedules it. */
export async function ensureJobForAgreement(requestId: string, businessId: string): Promise<Job> {
  const existing = await db.get("SELECT * FROM job WHERE request_id=?", requestId) as Row | undefined;
  if (existing) return fromRow(existing);
  const now = new Date().toISOString();
  const id = randomUUID();
  await db.run("INSERT INTO job (id, request_id, business_id, created_at, updated_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING", id, requestId, businessId, now, now);
  return fromRow(await db.get("SELECT * FROM job WHERE request_id=?", requestId) as Row);
}

export async function getJob(businessId: string, id: string): Promise<Job | null> {
  const r = await db.get("SELECT * FROM job WHERE id=? AND business_id=?", id, businessId) as Row | undefined;
  return r ? fromRow(r) : null;
}

export async function jobForRequest(requestId: string): Promise<Job | null> {
  const r = await db.get("SELECT * FROM job WHERE request_id=?", requestId) as Row | undefined;
  return r ? fromRow(r) : null;
}

export type ListedJob = Job & {
  reference: string; service: string; district: string; village: string; acres: number;
  /** Set for a job the provider entered themselves: there is no farmer to confirm it. */
  privateCustomer: string | null;
  /** Accepted but not paid: provisional, whatever its dates say. */
  awaitingPayment: boolean;
};

export async function listJobs(businessId: string): Promise<ListedJob[]> {
  const rows = await db.all(`SELECT j.*, r.reference, r.service, r.district, r.village, r.acres, r.private_to, r.contact_name,
         CASE WHEN ${AWAITING_PAYMENT_SQL()} THEN 1 ELSE 0 END AS awaiting_payment
       FROM job j JOIN service_request r ON r.id = j.request_id
       WHERE j.business_id=? ORDER BY COALESCE(j.start_date, '9999') ASC, j.created_at ASC`, businessId) as (Row & {
      reference: string; service: string; district: string; village: string; acres: number; private_to: string | null; contact_name: string;
      awaiting_payment: number;
    })[];
  return Promise.all(
    rows.map(async (r) => ({
      ...(await fromRow(r)), reference: r.reference, service: r.service, district: r.district, village: r.village, acres: r.acres,
      privateCustomer: r.private_to ? r.contact_name : null,
      awaitingPayment: Number(r.awaiting_payment) === 1 && ["unscheduled", "scheduled"].includes(r.status as string),
    })),
  );
}

/** Every job an asset is committed to that overlaps the window, ignoring one job being edited. */
/** A stored date read back the way the rest of Sagora writes one: 16 Nov 2026, not 2026-11-16.
 * These end up in front of a provider, so they match the dates on the screen around them. */
const onDay = (iso: string): string =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: ZONE });

export async function clashesFor(equipmentId: string, start: string, end: string, exceptJobId: string | null, t: Queries = db) {
  return await t.all(`SELECT j.id, r.reference, j.start_date, j.end_date
       FROM job_asset a JOIN job j ON j.id = a.job_id JOIN service_request r ON r.id = j.request_id
       WHERE a.equipment_id = ? AND j.status IN (${HOLDING.map(() => "?").join(",")})
         AND j.id <> COALESCE(?, '')
         AND j.start_date <= ? AND j.end_date >= ?`, equipmentId, ...HOLDING, exceptJobId, end, start) as { id: string; reference: string; start_date: string; end_date: string }[];
}

/** Other jobs the same operator is already on in that window. One person cannot run two machines at once. */
export async function operatorClashesFor(operatorId: string, start: string, end: string, exceptJobId: string | null, t: Queries = db) {
  return await t.all(`SELECT j.id, r.reference, j.start_date, j.end_date
       FROM job j JOIN service_request r ON r.id = j.request_id
       WHERE j.operator_id = ? AND j.status IN (${HOLDING.map(() => "?").join(",")})
         AND j.id <> COALESCE(?, '')
         AND j.start_date <= ? AND j.end_date >= ?`, operatorId, ...HOLDING, exceptJobId, end, start) as { id: string; reference: string; start_date: string; end_date: string }[];
}

export type ScheduleInput = { startDate: string; endDate: string; operatorId: string | null; assetIds: string[] };
export type ScheduleResult = { ok: true } | { ok: false; reason: string };

/**
 * Commits machines and an operator to a window. The clash check runs inside the transaction,
 * so two schedules racing for the same plough cannot both succeed.
 */
export async function scheduleJob(businessId: string, actorId: string, jobId: string, input: ScheduleInput): Promise<ScheduleResult> {
  const job = await getJob(businessId, jobId);
  if (!job) return { ok: false, reason: "That job is not yours." };
  if (["completed", "cancelled", "disputed"].includes(job.status)) return { ok: false, reason: "That job is finished." };
  if (input.endDate < input.startDate) return { ok: false, reason: "The end date must be on or after the start date." };
  if (input.assetIds.length === 0) return { ok: false, reason: "Choose at least one piece of equipment." };

  // Names are collected here, before the transaction: a lookup inside it would go through the
  // shared connection that the transaction itself is holding.
  const names = new Map<string, string>();
  const kinds = new Set<string>();
  for (const id of input.assetIds) {
    const asset = await getAsset(businessId, id);
    if (!asset) return { ok: false, reason: "Some of that equipment is not on your register." };
    const why = unavailableReason(asset);
    if (why) return { ok: false, reason: `${asset.name} cannot be used: ${why.toLowerCase()}.` };
    names.set(id, asset.name);
    kinds.add(asset.kind);
  }

  // The operator has to be there: recorded time away blocks them like another job does.
  if (input.operatorId) {
    const person = await db.get("SELECT name, away_from, away_to FROM team_member WHERE id=? AND business_id=?", input.operatorId, businessId) as
      { name: string; away_from: string | null; away_to: string | null } | undefined;
    if (person?.away_from && person.away_to && person.away_from <= input.endDate && person.away_to >= input.startDate) {
      return { ok: false, reason: `${person.name} is away from ${person.away_from} to ${person.away_to}. Choose another operator or other dates.` };
    }
  }

  // The equipment has to suit the work. This used to be one hardcoded rule — a harvest needs a
  // harvester — and is now read from the catalogue, so every service the handover added carries
  // its own requirement rather than silently accepting anything.
  const request = await getRequest(job.requestId);
  if (request) {
    const kit = kitFor(request.service);
    const hasPower = [...kinds].some((k) => canPower(request.service, k));
    if (!hasPower) {
      const wanted = [...kit.power, ...(kit.selfContained ?? [])].map(kindLabelOf).join(" or ");
      return { ok: false, reason: `This job needs ${wanted.toLowerCase() || "a suitable machine"}. Choose one from your register.` };
    }
    // A unit that does the work alone needs nothing hitched to it: "do not require a separate
    // tractor or thresher for a self-contained unit".
    const solo = [...kinds].some((k) => isSelfContainedFor(request.service, k));
    if (!solo) {
      for (const group of kit.implements) {
        if (![...kinds].some((k) => group.includes(k))) {
          return {
            ok: false,
            reason: `This job needs ${group.map(kindLabelOf).join(" or ").toLowerCase()}. Choose one from your register.`,
          };
        }
      }
    }
  }

  // "Reschedule and replacement swap reservations atomically; a failed change keeps the original"
  // (A08). Three things have to move together or not at all: which machines the job uses, the dates
  // it owns, and the reservation records behind them. The check and all three writes are one
  // transaction, so two schedules racing for the same plough cannot both pass and then both write,
  // and a refused change leaves the original booking exactly as it was.
  const travel = await travelDays();
  const window = blockWindow(input.startDate, input.endDate, travel);
  const requested: Requested[] = [
    ...input.assetIds.map((resourceId) => ({ kind: "equipment" as const, resourceId, label: names.get(resourceId) ?? "Equipment" })),
    ...(input.operatorId ? [{ kind: "operator" as const, resourceId: input.operatorId, label: "Operator" }] : []),
  ];

  const result = await db.tx<ScheduleResult>(async (t) => {
    await lockCapacity(t);
    // One check for everything, rather than the two this used to do. The old pair only knew about
    // other *jobs*, so a reschedule onto dates another provider's sent quote was holding went
    // through — the kind of overbooking the quote-time holds exist to prevent.
    const clashes = await holdClashes(requested, window, { jobId }, businessId, t);
    const first = clashes[0];
    if (first) {
      // Nothing written yet, so returning commits an empty transaction and the original stands.
      const label = first.kind === "operator" ? "This operator" : names.get(first.resourceId) ?? "That equipment";
      return { ok: false, reason: `${label} is ${first.why}.` };
    }

    await t.run("DELETE FROM job_asset WHERE job_id=?", jobId);
    const INSERT_ASSET = "INSERT INTO job_asset (job_id, equipment_id) VALUES (?,?)";
    for (const id of input.assetIds) await t.run(INSERT_ASSET, jobId, id);
    await t.run(`UPDATE job SET start_date=?, end_date=?, block_from=?, block_to=?, operator_id=?,
         status=CASE WHEN status='unscheduled' THEN 'scheduled' ELSE status END, updated_at=?
       WHERE id=? AND business_id=?`,
      input.startDate, input.endDate, window.from, window.to, input.operatorId,
      new Date().toISOString(), jobId, businessId);
    // The reservations follow the booking. Leaving them on the old week would mean the records and
    // the calendar disagreed, and a future clash check would believe whichever it read.
    await moveConverted(job.requestId, input.startDate, input.endDate, travel,
      [...input.assetIds, ...(input.operatorId ? [input.operatorId] : [])], t);
    return { ok: true };
  });
  if (!result.ok) return result;

  await audit(actorId, "job.scheduled", jobId, `${input.startDate}..${input.endDate} (+${travel}d travel)`);
  return { ok: true };
}

/** What is still missing before dispatch. Empty means the job is ready to go. */
export const notReady = (job: Pick<Job, "readyChecks">) => READY_CHECKS.filter((c) => !job.readyChecks.includes(c.id));

/** Ticks the readiness checklist. Only before the equipment has left: after that it is history. */
export async function saveReadiness(businessId: string, actorId: string, jobId: string, checks: string[]): Promise<boolean> {
  const ticked = READY_CHECKS.filter((c) => checks.includes(c.id)).map((c) => c.id);
  const now = new Date().toISOString();
  const res = await db.run(`UPDATE job SET ready_checks=?, ready_at=?, updated_at=?
       WHERE id=? AND business_id=? AND status='scheduled' AND mobilised_at IS NULL`,
    ticked.join(","), ticked.length === READY_CHECKS.length ? now : null, now, jobId, businessId);
  if (res.changes) await audit(actorId, "job.readiness", jobId, `${ticked.length}/${READY_CHECKS.length}`);
  return res.changes > 0;
}

/**
 * Everything standing between this job and the yard gate, beyond the readiness checklist.
 *
 * Karim's handover, 23 November 2026: "recheck before dispatch. Capacity that has gone stale stays
 * blocked until it is confirmed again", and "a new blocking fault must flag existing bookings for
 * action rather than cancelling them silently". Both of those have to bite somewhere, and this is
 * the somewhere: the moment a machine would actually leave.
 *
 * Deliberately not at acceptance. A farmer who has accepted a price should not lose it because the
 * provider has not clicked a button since yesterday — but a machine should not go out on a week-old
 * assurance either.
 */
export async function dispatchBlockers(businessId: string, jobId: string): Promise<string[]> {
  const out: string[] = [];
  const { flagsForJob, blockedByFlags } = await import("./flags");
  const stopped = blockedByFlags(await flagsForJob(jobId));
  if (stopped) out.push(stopped);

  const job = await getJob(businessId, jobId);
  if (!job) return ["That job is not yours."];

  const unpaid = await db.get(`SELECT 1 FROM job j WHERE j.id=? AND ${AWAITING_PAYMENT_SQL()}`, jobId);
  if (unpaid) out.push(NOT_PAID_BLOCKER);

  // Machines that cannot work today, whatever the register said when the quote went out.
  for (const risk of await atRiskAssets(businessId, job)) out.push(`${risk.name}: ${risk.why.toLowerCase()}`);

  const { capacityStale, capacityFreshHours, currentQuote } = await import("./quotes");
  const quote = await currentQuote(job.requestId, businessId);
  if (quote && capacityStale(quote, await capacityFreshHours())) {
    out.push("Confirm again that the machines are working and free: the last check has gone stale.");
  }
  return out;
}

export type DispatchResult = { ok: true } | { ok: false; reason: string };

/** The equipment has left for the farm. Needs every readiness check: a planned date is not a dispatch. */
export async function markMobilised(businessId: string, actorId: string, jobId: string): Promise<DispatchResult> {
  const blockers = await dispatchBlockers(businessId, jobId);
  // Said rather than swallowed: a provider stopped at the gate has to know by what.
  if (blockers.length) return { ok: false, reason: blockers.join(" ") };

  const now = new Date().toISOString();
  const res = await db.run(`UPDATE job SET mobilised_at=?, mobilised_by=?, updated_at=?
       WHERE id=? AND business_id=? AND status='scheduled' AND ready_at IS NOT NULL AND mobilised_at IS NULL`, now, actorId, now, jobId, businessId);
  if (!res.changes) return { ok: false, reason: "Finish the readiness checks first." };
  await audit(actorId, "job.mobilised", jobId);
  return { ok: true };
}

/**
 * The provider says again that the machines are fit and free, which clears a stale check.
 *
 * It rewrites the moment of the statement on the live quote rather than storing a second one,
 * because what matters at the gate is how recently somebody looked and the old answer is of no
 * further use. Who said it and when is in the audit log either way.
 */
export async function reconfirmCapacity(businessId: string, actorId: string, jobId: string): Promise<boolean> {
  const job = await getJob(businessId, jobId);
  if (!job) return false;
  const res = await db.run(`UPDATE quote SET capacity_confirmed_at=?, capacity_confirmed_by=?
       WHERE request_id=? AND business_id=? AND status='accepted'`,
    new Date().toISOString(), actorId, job.requestId, businessId);
  if (res.changes) await audit(actorId, "job.capacity_reconfirmed", jobId);
  return res.changes > 0;
}

/** Work has actually begun on the field: only once the equipment is there. */
export async function startWork(businessId: string, actorId: string, jobId: string): Promise<boolean> {
  const now = new Date().toISOString();
  const res = await db.run(`UPDATE job SET status='in_progress', started_at=?, started_by=?, updated_at=?
       WHERE id=? AND business_id=? AND status='scheduled' AND mobilised_at IS NOT NULL
         AND NOT ${AWAITING_PAYMENT_SQL("")}`, now, actorId, now, jobId, businessId);
  if (res.changes) await audit(actorId, "job.started", jobId);
  return res.changes > 0;
}

/**
 * The provider says what was done. This is a claim, not a delivery: the farmer decides that.
 *
 * On a Sagora job the work has to have started, and starting needs the booking paid, the readiness
 * checks done and the equipment on its way (R-02, 9 Dec 2026: SG-1052's completion form opened
 * while it was unpaid and its checks were incomplete). A private job has no farmer payment and no
 * dispatch gate, so its provider may report it straight from the schedule, as before.
 */
export async function reportWork(businessId: string, actorId: string, jobId: string, acres: number, note: string): Promise<boolean> {
  const now = new Date().toISOString();
  const res = await db.run(`UPDATE job SET status='work_reported', reported_acres=?, work_note=?, reported_at=?, updated_at=?
       WHERE id=? AND business_id=?
         AND (
           (status='in_progress' AND NOT ${AWAITING_PAYMENT_SQL("")})
           OR (status IN ('scheduled','in_progress') AND request_id IN (SELECT id FROM service_request WHERE private_to IS NOT NULL))
         )`, acres, note, now, now, jobId, businessId);
  if (!res.changes) return false;
  await audit(actorId, "job.work_reported", jobId, `${acres} acres`);
  // A private customer has no account to confirm with, so the provider's report closes it.
  await db.run(`UPDATE job SET status='completed', confirmed_at=?, updated_at=?
       WHERE id=? AND request_id IN (SELECT id FROM service_request WHERE private_to IS NOT NULL)`, now, now, jobId);
  return true;
}

/* ------------------------------------------------------------ private jobs */

export type PrivateJobInput = {
  customerName: string; customerPhone: string; service: string; acres: number; district: string; village: string; notes: string;
};

/** Work from outside Sagora: it blocks machines like any job and is never offered to anyone. */
export async function createPrivateJob(businessId: string, actorId: string, input: PrivateJobInput): Promise<string> {
  const now = new Date().toISOString();
  const requestId = randomUUID();
  const jobId = randomUUID();
  await db.tx(async (t) => {
    const reference = await nextReference(t);
    await t.run(`INSERT INTO service_request
        (id, reference, private_to, contact_name, contact_phone, service, acres, preferred_date, district, village, notes, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,'in_progress',?,?)`, requestId, reference, businessId, input.customerName, input.customerPhone,
      input.service, input.acres, now.slice(0, 10), input.district, input.village, input.notes, now, now);
    await t.run("INSERT INTO job (id, request_id, business_id, created_at, updated_at) VALUES (?,?,?,?,?)", jobId, requestId, businessId, now, now);
  });
  await audit(actorId, "job.private_created", jobId);
  return jobId;
}

/* --------------------------------------------------------------- breakdowns */

/** Machine swaps on a job, oldest first. The audit log already keeps them for good. */
export async function machineChanges(jobId: string): Promise<{ at: string; detail: string }[]> {
  return await db.all("SELECT at, detail FROM audit_log WHERE entity_id=? AND action='job.machine_replaced' ORDER BY at ASC", jobId) as { at: string; detail: string }[];
}

/** A provider cannot replace a broken machine: hands the job to Sagora, who can arrange a refund. */
export async function reportNoReplacement(businessId: string, actorId: string, jobId: string): Promise<boolean> {
  const job = await getJob(businessId, jobId);
  if (!job) return false;
  const at = await atRiskAssets(businessId, job);
  if (at.length === 0) return false;
  await db.tx(async (t) => {
    const open = await t.get("SELECT id FROM exception_case WHERE request_id=? AND kind='no_replacement' AND status='open'", job.requestId);
    if (open) return;
    await t.run("INSERT INTO exception_case (id, request_id, kind, detail, opened_at) VALUES (?,?,'no_replacement',?,?)",
      randomUUID(), job.requestId, `No replacement for ${at.map((a) => a.name).join(", ")}`, new Date().toISOString());
  });
  await audit(actorId, "job.no_replacement", jobId);
  return true;
}

/* --------------------------------------------------------------- the farmer */

export type FarmerDecision = { ok: true } | { ok: false; reason: string };

/** A farmer with no account confirms by phone, and the coordinator who took the request records it. */
export async function confirmOnBehalf(staffId: string, requestId: string): Promise<FarmerDecision> {
  const row = await db.get(`SELECT j.id FROM job j JOIN service_request r ON r.id = j.request_id
       WHERE j.request_id=? AND r.assisted_by IS NOT NULL AND j.status='work_reported'`, requestId) as { id: string } | undefined;
  if (!row) return { ok: false, reason: "There is nothing to confirm on this request yet." };
  const now = new Date().toISOString();
  await db.run("UPDATE job SET status='completed', confirmed_at=?, updated_at=? WHERE id=?", now, now, row.id);
  await db.run("UPDATE service_request SET status='completed', updated_at=? WHERE id=?", now, requestId);
  await audit(staffId, "job.confirmed_for_farmer", row.id);
  return { ok: true };
}

/** Silence is not consent: only the farmer's explicit confirmation completes a job. */
export async function confirmDelivery(farmerId: string, requestId: string): Promise<FarmerDecision> {
  const row = await db.get(`SELECT j.id FROM job j JOIN service_request r ON r.id = j.request_id
       WHERE j.request_id=? AND ${OWNED_BY("r.")} AND j.status='work_reported'`, requestId, farmerId, farmerId) as { id: string } | undefined;
  if (!row) return { ok: false, reason: "There is nothing to confirm on this request yet." };
  await db.run("UPDATE job SET status='completed', confirmed_at=?, updated_at=? WHERE id=?", new Date().toISOString(), new Date().toISOString(), row.id);
  await db.run("UPDATE service_request SET status='completed', updated_at=? WHERE id=?", new Date().toISOString(), requestId);
  await audit(farmerId, "job.confirmed", row.id);
  return { ok: true };
}

export async function raiseConcern(farmerId: string, requestId: string, concern: string): Promise<FarmerDecision> {
  const row = await db.get(`SELECT j.id FROM job j JOIN service_request r ON r.id = j.request_id
       WHERE j.request_id=? AND ${OWNED_BY("r.")} AND j.status='work_reported'`, requestId, farmerId, farmerId) as { id: string } | undefined;
  if (!row) return { ok: false, reason: "There is nothing to raise a concern about yet." };
  if (concern.trim().length < 4) return { ok: false, reason: "Say what the problem is." };
  await db.run("UPDATE job SET status='disputed', concern=?, updated_at=? WHERE id=?", concern.trim(), new Date().toISOString(), row.id);
  await audit(farmerId, "job.concern_raised", row.id, concern.trim());
  return { ok: true };
}

/* -------------------------------------------------------- the start day */

// Joseph, 11 Dec 2026: on the day work is due to start the farmer is asked whether the provider
// has started, by email and in the app. A "yes" from the farmer, or from a coordinator who rang
// them, settles it. A job due with neither that nor a start from the provider is in Sagora's queue.

/** Today's date where the farmers are, as YYYY-MM-DD. */
export const localDay = (d = new Date()): string => d.toLocaleDateString("en-CA", { timeZone: ZONE });

/** Paid Sagora work due to start on or before today that nobody has said has started. */
const DUE_UNCONFIRMED = (j: string) => `${j}.request_id IN (SELECT id FROM service_request WHERE private_to IS NULL)
  AND ${j}.start_confirmed_at = ''
  AND ${j}.start_date IS NOT NULL AND ${j}.status IN ('scheduled','in_progress')
  AND EXISTS (SELECT 1 FROM booking b WHERE b.request_id = ${j}.request_id)`;

/**
 * The farmer says the provider has started. `staffId` records a coordinator doing it after a
 * phone call, for any request; without it, the request must be the farmer's own.
 */
export async function confirmStarted(actorId: string, requestId: string, staffId?: string): Promise<FarmerDecision> {
  const owned = staffId ? "" : `AND ${OWNED_BY("r.")}`;
  const row = await db.get(`SELECT j.id FROM job j JOIN service_request r ON r.id = j.request_id
       WHERE j.request_id=? ${owned} AND ${DUE_UNCONFIRMED("j")} AND j.start_date <= ?`,
    ...(staffId ? [requestId, localDay()] : [requestId, actorId, actorId, localDay()])) as { id: string } | undefined;
  if (!row) return { ok: false, reason: "There is no work due to start on this request today." };
  const now = new Date().toISOString();
  await db.run("UPDATE job SET start_confirmed_at=?, start_confirmed_by=?, updated_at=? WHERE id=? AND start_confirmed_at=''",
    now, staffId ? `staff:${staffId}` : `farmer:${actorId}`, now, row.id);
  await audit(staffId ?? actorId, staffId ? "job.start_confirmed_for_farmer" : "job.start_confirmed", row.id);
  return { ok: true };
}

/**
 * Asks each farmer whose work is due today whether it has started. Run by the daily cron; one
 * message per job per start date, however often it runs.
 */
export async function sendStartChecks(): Promise<number> {
  const { notify } = await import("./outbox");
  const rows = await db.all(`SELECT j.start_date, r.reference, r.contact_email, b.name AS business FROM job j
       JOIN service_request r ON r.id = j.request_id JOIN provider_business b ON b.id = j.business_id
       WHERE ${DUE_UNCONFIRMED("j")} AND j.start_date = ? AND r.status <> 'cancelled'`, localDay()) as
    { start_date: string; reference: string; contact_email: string | null; business: string }[];
  let sent = 0;
  for (const r of rows) {
    if (!r.contact_email) continue;
    await notify({
      kind: "job.start_check",
      dedupeKey: `job.start_check:${r.reference}:${r.start_date}`,
      to: r.contact_email,
      subject: `Has ${r.business} started work on ${r.reference}?`,
      text: `The work on ${r.reference} is due to start today. When ${r.business} has started on your farm, ` +
        `open your request on Sagora and confirm it. If they have not come, Sagora will call you.`,
    });
    sent++;
  }
  return sent;
}

/** The farmer is told when the provider has no replacement for a machine that cannot work. */
export async function tellFarmerNoReplacement(jobId: string): Promise<void> {
  const r = await db.get(`SELECT r.reference, r.contact_email, b.name AS business FROM job j
       JOIN service_request r ON r.id = j.request_id JOIN provider_business b ON b.id = j.business_id
       WHERE j.id=? AND r.private_to IS NULL`, jobId) as { reference: string; contact_email: string | null; business: string } | undefined;
  if (!r?.contact_email) return;
  const { notify } = await import("./outbox");
  await notify({
    kind: "job.no_replacement",
    dedupeKey: `job.no_replacement:${jobId}`,
    to: r.contact_email,
    subject: `A machine for ${r.reference} has broken down`,
    text: `${r.business} has a machine for ${r.reference} that cannot work, and no replacement yet. ` +
      `Sagora will contact you to agree a new date, or a refund if you would rather not wait.`,
  });
}

/** Machines on this job that cannot currently work, so the job can be flagged without losing it. */
export async function atRiskAssets(businessId: string, job: Job): Promise<{ name: string; why: string }[]> {
  const out: { name: string; why: string }[] = [];
  for (const id of job.assetIds) {
    const asset = await getAsset(businessId, id);
    if (!asset) continue;
    const why = unavailableReason(asset);
    if (why) out.push({ name: asset.name, why });
  }
  return out;
}

export type FarmerBooking = Job & {
  reference: string; service: string; district: string; village: string; acres: number;
  businessName: string; amountMinor: number; totalMinor: number; assetNames: string[];
};

/**
 * What the farmer calls a booking: work they have agreed to, with the provider's name attached.
 * Their own requests only — the farmer id comes from the session, never from a form.
 */
export async function bookingsForFarmer(farmerId: string): Promise<FarmerBooking[]> {
  const rows = await db.all(`SELECT j.*, r.reference, r.service, r.district, r.village, r.acres,
              b.name AS business_name, a.amount_minor, a.fee_minor
       FROM job j
       JOIN service_request r ON r.id = j.request_id
       JOIN provider_business b ON b.id = j.business_id
       LEFT JOIN agreement a ON a.request_id = j.request_id
       WHERE r.farmer_id = ?
       ORDER BY COALESCE(j.start_date, '9999') ASC, j.created_at DESC`, farmerId) as (Row & {
      reference: string; service: string; district: string; village: string; acres: number;
      business_name: string; amount_minor: number | null; fee_minor: number | null;
    })[];

  return Promise.all(
    rows.map(async (r) => {
      const job = await fromRow(r);
      const names = await Promise.all(
        job.assetIds.map(async (id) => {
          const a = (await db.get("SELECT name FROM equipment WHERE id=?", id)) as { name: string } | undefined;
          return a?.name ?? "Equipment";
        }),
      );
      return {
        ...job,
        reference: r.reference, service: r.service, district: r.district, village: r.village, acres: r.acres,
        businessName: r.business_name,
        amountMinor: Number(r.amount_minor ?? 0), assetNames: names,
        // What the farmer pays: the provider's price and Sagora's fee. The figure every farmer
        // screen says is "to pay".
        totalMinor: Number(r.amount_minor ?? 0) + Number(r.fee_minor ?? 0),
      };
    }),
  );
}

/** The four tabs the design gives the farmer's bookings list. */
export const BOOKING_TABS = [
  { id: "upcoming", label: "Upcoming", statuses: ["unscheduled", "scheduled"] },
  { id: "in_progress", label: "In progress", statuses: ["in_progress", "work_reported", "disputed"] },
  { id: "completed", label: "Completed", statuses: ["completed"] },
  { id: "cancelled", label: "Cancelled", statuses: ["cancelled"] },
] as const;

export type BookingTab = (typeof BOOKING_TABS)[number]["id"];
