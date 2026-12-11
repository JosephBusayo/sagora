import "server-only";
import { randomUUID } from "node:crypto";
import { db, type Queries } from "./db";
import { DISTRICTS, SERVICES, audit } from "./business";
import { coverageOf, type Coverage } from "./coverage";
import { leadService, setOperations } from "./operations";

/**
 * Service requests: a farmer asks for ploughing or harvesting, providers see it and
 * (from the next stage) quote for it.
 *
 * A request is NOT a booking. It carries no price, no commitment and no reserved machine.
 * That line is a rule from the brief and the reason the states below never say "Pending".
 */

export type RequestStatus = "awaiting_quotes" | "quotes_sent" | "in_progress" | "completed" | "cancelled";

/** Plain words, never a bare "Pending" (brief rule). */
export const STATUS_LABEL: Record<RequestStatus, string> = {
  awaiting_quotes: "Awaiting quotes",
  quotes_sent: "Quotes sent",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export type ServiceRequest = {
  /** Accepted, not paid. Only set where it was asked for (the farmer's own lists). */
  awaitingPayment?: boolean;
  id: string;
  reference: string;
  farmerId: string | null;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  service: string;
  acres: number;
  landAccess: string;
  landCondition: string;
  landClearance: string;
  crop: string;
  /** UC06: upland or lowland, and for harvesting the variety, planting date and readiness. */
  landType: string;
  cropVariety: string;
  plantedOn: string;
  cropReadiness: string;
  /** The one business this stays with. Never converted into a general request. */
  directTo: string | null;
  /** The coordinator who took it, when the farmer has no account. */
  assistedBy: string | null;
  callerName: string;
  callerRelation: string;
  mayAccept: string;
  preferredDate: string;
  alternateDate: string | null;
  district: string;
  /** Empty in the Western Area, and on requests made before it was asked. */
  chiefdom: string;
  village: string;
  notes: string;
  status: RequestStatus;
  createdAt: string;
};

type Row = {
  id: string; reference: string; farmer_id: string | null; contact_name: string; contact_phone: string;
  contact_email: string; service: string; acres: number; land_access: string; land_condition: string;
  land_clearance: string; crop: string; land_type?: string; crop_variety?: string; planted_on?: string; crop_readiness?: string; direct_to: string | null; assisted_by: string | null;
  caller_name: string; caller_relation: string; may_accept: string; preferred_date: string; alternate_date: string | null;
  district: string; chiefdom: string | null; village: string; notes: string; status: RequestStatus; created_at: string;
};

const fromRow = (r: Row): ServiceRequest => ({
  id: r.id, reference: r.reference, farmerId: r.farmer_id, contactName: r.contact_name,
  contactPhone: r.contact_phone, contactEmail: r.contact_email, service: r.service, acres: r.acres,
  landAccess: r.land_access, landCondition: r.land_condition, landClearance: r.land_clearance,
  crop: r.crop, landType: r.land_type ?? "", cropVariety: r.crop_variety ?? "", plantedOn: r.planted_on ?? "", cropReadiness: r.crop_readiness ?? "",
  directTo: r.direct_to, assistedBy: r.assisted_by, callerName: r.caller_name,
  callerRelation: r.caller_relation, mayAccept: r.may_accept,
  preferredDate: r.preferred_date, alternateDate: r.alternate_date, district: r.district,
  chiefdom: r.chiefdom ?? "", village: r.village, notes: r.notes, status: r.status, createdAt: r.created_at,
});

export const serviceLabel = (id: string) => SERVICES.find((s) => s.id === id)?.label ?? id;

/**
 * Human reference, as in the design: SG-1048. Takes the transaction it must run in, so the
 * number and the request it belongs to are allocated together or not at all.
 */
export async function nextReference(t: Queries): Promise<string> {
  await t.run("INSERT INTO reference_counter (name, value) VALUES ('request', 1047) ON CONFLICT(name) DO NOTHING");
  await t.run("UPDATE reference_counter SET value = value + 1 WHERE name = 'request'");
  const row = (await t.get("SELECT value FROM reference_counter WHERE name = 'request'")) as { value: number };
  return `SG-${row.value}`;
}

export type Assisted = { by: string; callerName: string; callerRelation: string; mayAccept: string };

export type NewRequest = {
  /**
   * The stage the request leads with, which is the first one in the farming year.
   *
   * On a single-service request that is the service, as it always was. On a package it is the
   * earliest stage — so every screen, filter and notification that reads this column keeps saying
   * something true, and the hundred-odd places that read `request.service` needed no change.
   */
  service: string;
  /**
   * Every stage the farmer asked for, in any order: `setOperations` sorts them.
   *
   * Left out on a single-service request, where `service` is the whole of it. See lib/operations.ts
   * for why both exist rather than this replacing `service` outright.
   */
  services?: string[];
  acres: number;
  landAccess: string;
  landCondition: string;
  landClearance: string;
  crop?: string;
  landType?: string;
  cropVariety?: string;
  plantedOn?: string;
  cropReadiness?: string;
  directTo?: string | null;
  assisted?: Assisted;
  preferredDate: string;
  alternateDate: string | null;
  district: string;
  chiefdom?: string;
  village: string;
  notes: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  /** The form's own key, the same on every send of that form. See migration 011. */
  submissionKey?: string | null;
};

/** A key the server made for a form: anything else is ignored rather than trusted. */
export const isSubmissionKey = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);

/** How long an identical request counts as a resubmission of the first, not a new one. */
const RESUBMIT_WINDOW_MS = 10 * 60_000;

export async function createRequest(farmerId: string | null, input: NewRequest): Promise<ServiceRequest> {
  const now = new Date().toISOString();
  const id = randomUUID();
  // One transaction, so a reference is never allocated without the request it belongs to.
  const owner = input.assisted?.by ?? farmerId;
  // The column always holds the stage the work leads with, worked out here rather than taken from
  // the caller, so `service` and `request_operation` cannot disagree however the request arrived.
  const services = input.services?.length ? input.services : [input.service];
  const lead = leadService(services);
  let key = input.submissionKey && isSubmissionKey(input.submissionKey) ? input.submissionKey : null;
  const reference = await db.tx(async (t) => {
    // The same form sent again: the request it already made, whatever happened to the first reply.
    const sentBefore = async () => key ? await t.get(`SELECT id, reference, farmer_id, assisted_by FROM service_request WHERE submission_key=?`, key) as
      { id: string; reference: string; farmer_id: string | null; assisted_by: string | null } | undefined : undefined;
    const before = await sentBefore();
    if (before) {
      // A key only ever answers for whoever made it.
      if ((before.assisted_by ?? before.farmer_id) === owner) return { existing: before.id, reference: before.reference };
      key = null;
    }
    // A farmer whose connection dropped and who sends the same form again gets the request they
    // already made, not a second one with its own reference.
    if (farmerId && !input.assisted) {
      // Same farmer, same field, same day, same stages. The stage count is part of it: a farmer
      // who asked for ploughing and then, ten minutes later, for ploughing and harrowing has asked
      // for two different things and should get two requests.
      const wanted = services.length;
      const same = await t.get(`SELECT r.id, r.reference FROM service_request r
           WHERE r.farmer_id=? AND r.service=? AND r.acres=? AND r.district=? AND r.village=? AND r.preferred_date=?
             AND COALESCE(r.direct_to, '')=? AND r.status='awaiting_quotes' AND r.created_at >= ?
             AND (SELECT COUNT(*) FROM request_operation o WHERE o.request_id = r.id) = ?
           ORDER BY r.created_at DESC LIMIT 1`, farmerId, lead, input.acres, input.district, input.village, input.preferredDate,
        input.directTo ?? "", new Date(Date.now() - RESUBMIT_WINDOW_MS).toISOString(), wanted) as { id: string; reference: string } | undefined;
      if (same) return { existing: same.id, reference: same.reference };
    }
    const next = await nextReference(t);
    const inserted = await t.run(`INSERT INTO service_request
        (id, reference, farmer_id, contact_name, contact_phone, contact_email, service, acres,
         land_access, land_condition, land_clearance, crop, direct_to, assisted_by, caller_name, caller_relation, may_accept,
         preferred_date, alternate_date, district, chiefdom, village, notes, submission_key, created_at, updated_at,
         land_type, crop_variety, planted_on, crop_readiness)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`, id, next, farmerId, input.contactName, input.contactPhone, input.contactEmail,
      lead, input.acres, input.landAccess, input.landCondition, input.landClearance, input.crop ?? "", input.directTo ?? null,
      input.assisted?.by ?? null, input.assisted?.callerName ?? "", input.assisted?.callerRelation ?? "", input.assisted?.mayAccept ?? "",
      input.preferredDate, input.alternateDate, input.district, input.chiefdom ?? "",
      input.village, input.notes, key, now, now,
      input.landType ?? "", input.cropVariety ?? "", input.plantedOn ?? "", input.cropReadiness ?? "");
    if (!inserted.changes) {
      // Both sends arrived together and the other one saved first.
      const other = await sentBefore();
      if (other) return { existing: other.id, reference: other.reference };
    }
    // Every request gets its stages, so nothing downstream has to cope with a request that has
    // none. A single-service request is a list of one.
    if (inserted.changes) await setOperations(t, id, services, now);
    return { existing: null, reference: next };
  });
  if (reference.existing) return (await getById(reference.existing))!;
  await audit(input.assisted?.by ?? farmerId ?? "guest", input.assisted ? "request.assisted" : "request.created", id, reference.reference);
  return (await getById(id))!;
}

/** Details only, and only while nobody has priced them: what a provider quoted must not move. */
export async function updateRequest(
  farmerId: string, id: string,
  d: Omit<NewRequest, "contactName" | "contactPhone" | "contactEmail" | "directTo" | "assisted">,
): Promise<boolean> {
  // The stages move with the details, and only while nobody has priced them. `service` follows the
  // list rather than being set beside it, so the lead stage can never disagree with the operations.
  const services = d.services?.length ? d.services : [d.service];
  const lead = leadService(services);
  const res = await db.run(`UPDATE service_request SET service=?, acres=?, land_access=?, land_condition=?, land_clearance=?, crop=?,
       preferred_date=?, alternate_date=?, district=?, chiefdom=?, village=?, notes=?, updated_at=?,
       land_type=?, crop_variety=?, planted_on=?, crop_readiness=?
       WHERE id=? AND ${OWNED_BY()} AND status='awaiting_quotes'`,
    lead, d.acres, d.landAccess, d.landCondition, d.landClearance, d.crop ?? "", d.preferredDate, d.alternateDate,
    d.district, d.chiefdom ?? "", d.village, d.notes, new Date().toISOString(),
    d.landType ?? "", d.cropVariety ?? "", d.plantedOn ?? "", d.cropReadiness ?? "", id, farmerId, farmerId);
  if (res.changes) {
    await db.tx(async (t) => setOperations(t, id, services, new Date().toISOString()));
    await audit(farmerId, "request.edited", id);
  }
  return res.changes > 0;
}

export async function getById(id: string): Promise<ServiceRequest | null> {
  const r = await db.get("SELECT * FROM service_request WHERE id = ?", id) as Row | undefined;
  return r ? fromRow(r) : null;
}

export async function getByReference(reference: string): Promise<ServiceRequest | null> {
  const r = await db.get("SELECT * FROM service_request WHERE reference = ?", reference) as Row | undefined;
  return r ? fromRow(r) : null;
}

export async function listForFarmer(farmerId: string): Promise<ServiceRequest[]> {
  const rows = await db.all(`SELECT r.*,
         CASE WHEN r.status = 'in_progress'
               AND EXISTS (SELECT 1 FROM agreement a WHERE a.request_id = r.id)
               AND NOT EXISTS (SELECT 1 FROM booking b WHERE b.request_id = r.id)
              THEN 1 ELSE 0 END AS awaiting_payment
       FROM service_request r WHERE r.farmer_id = ? ORDER BY r.created_at DESC, r.id DESC`, farmerId) as (Row & { awaiting_payment: number })[];
  return rows.map((r) => ({ ...fromRow(r), awaitingPayment: Number(r.awaiting_payment) === 1 }));
}

/**
 * The status a farmer reads. QA-05: a quote accepted but not yet paid read "In progress", which
 * told the farmer the work was under way when what it was waiting for was them.
 */
export function farmerStatusLabel(r: Pick<ServiceRequest, "status" | "awaitingPayment">): string {
  return r.awaitingPayment ? "Awaiting payment" : STATUS_LABEL[r.status];
}

/* --------------------------------------------------------- provider browse */

export type Filters = { service?: string; district?: string; window?: string; reference?: string };

/** The business a list is for: its coverage is read from lib/coverage.ts. */
// What browsing needs of a business: who it is, and where and what it works. The office
// district is not part of it — see migration 034.
type Provider = { id: string; operatingDistricts: string[]; services: string[] };

/** Requests sent to this business, and open requests in any district and service it covers. */
function coverageClause(c: Coverage, where: string[], params: (string | number)[]) {
  if (!c.areas.length) {
    where.push("direct_to = ?");
    params.push(c.id);
    return;
  }
  where.push(`(direct_to = ? OR (direct_to IS NULL AND (${c.areas.map(() => "(district = ? AND service = ?)").join(" OR ")})))`);
  params.push(c.id, ...c.areas.flatMap((a) => [a.district, a.service]));
}
/**
 * Drops packages this provider cannot see all the way through.
 *
 * Karim's handover, 23 November 2026: "All stages must be covered before the package is quoted." A
 * provider who ploughs but does not plant has nothing to offer a farmer who asked for both, and
 * listing it would waste their time and the farmer's.
 *
 * A request sent directly to one business is exempt, as it is from every coverage rule: the farmer
 * chose them on purpose and may well have talked to them already.
 *
 * Written as a NOT EXISTS over the stages rather than a filter in JavaScript, because the browse
 * query is paginated and a post-filter would give pages of inconsistent length and a wrong total.
 */
function allStagesClause(c: Coverage, where: string[], params: (string | number)[]) {
  if (!c.areas.length) return; // coverageClause has already narrowed this to direct requests
  const pairs = c.areas.map(() => "(service_request.district = ? AND o.service = ?)").join(" OR ");
  where.push(`(direct_to = ? OR NOT EXISTS (
       SELECT 1 FROM request_operation o
        WHERE o.request_id = service_request.id AND NOT (${pairs})))`);
  params.push(c.id, ...c.areas.flatMap((a) => [a.district, a.service]));
}

export const DATE_WINDOWS = [
  { id: "", label: "All dates" },
  { id: "30", label: "Next 30 days" },
  { id: "90", label: "Next 3 months" },
  { id: "past", label: "Date has passed" },
] as const;

export const PAGE_SIZE = 7;

/**
 * What a provider can browse. Only the farmer's service details are listed: name, phone and
 * email stay out until there is a reason to share them, which is the quote stage.
 */
export async function browse(filters: Filters, page: number, business: Provider): Promise<{ rows: ServiceRequest[]; total: number; pages: number }> {
  const where: string[] = ["status <> 'cancelled'", "private_to IS NULL"];
  const params: (string | number)[] = [];
  const cover = await coverageOf(business);
  coverageClause(cover, where, params);
  allStagesClause(cover, where, params);
  if (filters.reference) {
    where.push("reference = ?");
    params.push(filters.reference);
  }
  if (filters.service && SERVICES.some((s) => s.id === filters.service)) {
    // Any stage, not only the lead one: a provider filtering for harrowing wants the package whose
    // second stage is harrowing as much as the plain harrowing job.
    where.push("EXISTS (SELECT 1 FROM request_operation o WHERE o.request_id = service_request.id AND o.service = ?)");
    params.push(filters.service);
  }
  if (filters.district && (DISTRICTS as readonly string[]).includes(filters.district)) {
    where.push("district = ?");
    params.push(filters.district);
  }
  const today = new Date().toISOString().slice(0, 10);
  if (filters.window === "past") {
    where.push("preferred_date < ?");
    params.push(today);
  } else if (filters.window === "30" || filters.window === "90") {
    const end = new Date(Date.now() + Number(filters.window) * 86400000).toISOString().slice(0, 10);
    where.push("preferred_date >= ? AND preferred_date <= ?");
    params.push(today, end);
  }
  const clause = `WHERE ${where.join(" AND ")}`;
  const total = Number((await db.get(`SELECT COUNT(*) AS n FROM service_request ${clause}`, ...params) as { n: number }).n);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, page), pages);
  // Newest first (Joseph, 25 Nov 2026). It used to lead with the soonest preferred date, which
  // put a request raised months ago at the top whenever its date happened to be near, and buried
  // this morning's. Ordered in the query, not after paging, so page 2 carries on where page 1
  // stopped; `id` breaks a tie so two requests saved in the same millisecond keep a fixed order
  // and never swap places between pages.
  const rows = await db.all(`SELECT * FROM service_request ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, ...params, PAGE_SIZE, (safePage - 1) * PAGE_SIZE) as Row[];
  return { rows: rows.map(fromRow), total, pages };
}

/** Matches a reference, village or district. LIKE wildcards in the search are taken literally. */
const likeTerm = (q: string) => `%${q.toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
const REQUEST_MATCH = `(LOWER(reference) LIKE ? ESCAPE '\\' OR LOWER(village) LIKE ? ESCAPE '\\' OR LOWER(district) LIKE ? ESCAPE '\\')`;

export async function searchForFarmer(farmerId: string, q: string): Promise<ServiceRequest[]> {
  const t = likeTerm(q);
  const rows = await db.all(`SELECT * FROM service_request WHERE farmer_id=? AND ${REQUEST_MATCH} ORDER BY created_at DESC LIMIT 25`, farmerId, t, t, t) as Row[];
  return rows.map(fromRow);
}

/** The same list a provider can browse: no contact details, nothing withdrawn. */
export async function searchForProvider(q: string, business: Provider): Promise<ServiceRequest[]> {
  const t = likeTerm(q);
  const where: string[] = [];
  const params: (string | number)[] = [];
  const cover = await coverageOf(business);
  coverageClause(cover, where, params);
  allStagesClause(cover, where, params);
  const also = ` AND ${where.join(" AND ")}`;
  const rows = await db.all(`SELECT * FROM service_request WHERE status <> 'cancelled' AND private_to IS NULL${also} AND ${REQUEST_MATCH} ORDER BY created_at DESC LIMIT 25`, ...params, t, t, t) as Row[];
  return rows.map(fromRow);
}

/**
 * Approved businesses covering this request, to tell them it exists. Their own sign-in email.
 *
 * `services` is every stage of a package. All of them have to be covered, by the same rule that
 * keeps the package off the browse list — a notification a provider cannot act on is worse than no
 * notification, because next time they will not read it.
 */
export async function providersCovering(
  r: { district: string; service: string; services?: string[] },
): Promise<{ businessId: string; email: string }[]> {
  const stages = r.services?.length ? r.services : [r.service];
  // A business with no coverage rows yet is matched on the districts it said it operates in,
  // times the services it offers. Never on b.district, which is where its office is: an office
  // in a district is not an offer to work there (migration 034).
  const covers = stages.map(() => `(
         EXISTS (SELECT 1 FROM provider_coverage c WHERE c.business_id = b.id AND c.status = 'active' AND c.district = ? AND c.service = ?)
         OR (NOT EXISTS (SELECT 1 FROM provider_coverage c WHERE c.business_id = b.id)
             AND b.operating_districts LIKE ? AND b.services LIKE ?))`).join(" AND ");
  const params = stages.flatMap((service) => [r.district, service, `%"${r.district}"%`, `%"${service}"%`]);
  const rows = await db.all(`SELECT b.id AS id, u.email AS email FROM provider_business b
       JOIN "user" u ON u.id = b.user_id
       WHERE b.status = 'approved' AND ${covers}`, ...params) as { id: string; email: string }[];
  return rows.map((b) => ({ businessId: b.id, email: b.email }));
}

/**
 * Who may act on a request as its farmer: the farmer's own account id, or, for a request sent
 * without an account, "guest:<request id>", which only lib/guest.ts hands out, and only to a browser
 * that came in with the request's tracking code and phone number.
 */
export const guestActor = (requestId: string) => `guest:${requestId}`;

/** SQL for "this actor owns the request row"; binds the actor twice. `a` is the table alias with its dot. */
export const OWNED_BY = (a = "") => `(${a}farmer_id = ? OR (${a}farmer_id IS NULL AND ? = 'guest:' || ${a}id))`;

export const ownedBy = (r: { id: string; farmerId: string | null }, actor: string) =>
  r.farmerId ? r.farmerId === actor : actor === guestActor(r.id);

/** A farmer can withdraw their own request while nobody has started work. */
export async function cancel(farmerId: string, id: string): Promise<boolean> {
  const now = new Date().toISOString();
  // The request, its open quotes and what those quotes hold, in one step (R-01, 9 Dec 2026).
  // Withdrawing used to mark only the request, so SG-1053's quote still waited for an answer and
  // its harvester stayed reserved until the provider withdrew the quote by hand. Only this
  // request's own holds are touched, and only live ones, so a second withdrawal releases nothing
  // and a later booking's dates are never freed by it.
  const changed = await db.tx(async (t) => {
    const res = await t.run(`UPDATE service_request SET status='cancelled', updated_at=?
         WHERE id=? AND ${OWNED_BY()} AND status IN ('awaiting_quotes','quotes_sent')`, now, id, farmerId, farmerId);
    if (!res.changes) return 0;
    await closeOpenQuotes(t, id, now, "Farmer withdrew the request");
    return res.changes;
  });
  if (changed) await audit(farmerId, "request.cancelled", id);
  return changed > 0;
}

/**
 * Closes every quote still waiting on a request and lets go of what they hold. For a request that
 * is being withdrawn or cancelled; call it inside that same transaction.
 */
export async function closeOpenQuotes(t: Queries, requestId: string, now: string, reason: string): Promise<void> {
  await t.run(`UPDATE quote SET status='withdrawn' WHERE request_id=? AND status='sent'`, requestId);
  await t.run(`UPDATE resource_hold SET status='released', released_at=?, release_reason=?
       WHERE request_id=? AND status='held'`, now, reason, requestId);
}

/* ---------------------------------------------------------- assisted requests */

/** The local part of a number, so 076 123 456, +23276123456 and 23276123456 match. */
export const phoneKey = (p: string) => p.replace(/\D/g, "").slice(-8);

/**
 * Open requests already made from this number (UC07): a second call about the same job is added
 * to the first record rather than making another booking. Matching is done here rather than in
 * SQL because numbers were typed in many shapes.
 */
export async function openRequestsForPhone(phone: string): Promise<ServiceRequest[]> {
  const want = phoneKey(phone);
  if (want.length < 6) return [];
  const rows = await db.all(`SELECT * FROM service_request WHERE status NOT IN ('cancelled','completed') AND private_to IS NULL
       ORDER BY created_at DESC LIMIT 2000`) as Row[];
  return rows.map(fromRow).filter((r) => phoneKey(r.contactPhone) === want);
}

export type ContactEntry = { id: string; outcome: string; createdAt: string };

export async function listAssisted(): Promise<ServiceRequest[]> {
  const rows = await db.all("SELECT * FROM service_request WHERE assisted_by IS NOT NULL ORDER BY created_at DESC LIMIT 100") as Row[];
  return rows.map(fromRow);
}

export async function contactsFor(requestId: string): Promise<ContactEntry[]> {
  const rows = await db.all("SELECT id, outcome, created_at FROM request_contact WHERE request_id=? ORDER BY created_at DESC", requestId) as { id: string; outcome: string; created_at: string }[];
  return rows.map((r) => ({ id: r.id, outcome: r.outcome, createdAt: r.created_at }));
}

export async function logContact(staffId: string, requestId: string, outcome: string): Promise<void> {
  await db.run("INSERT INTO request_contact (id, request_id, staff_id, outcome, created_at) VALUES (?,?,?,?,?)", randomUUID(), requestId, staffId, outcome, new Date().toISOString());
}

/**
 * How many providers have answered each of these requests: asked to visit the farm, or sent a
 * quote that still stands. Counted from the records, so a list can say it without opening each one.
 */
export async function respondersFor(requestIds: readonly string[]): Promise<Record<string, number>> {
  if (requestIds.length === 0) return {};
  const marks = requestIds.map(() => "?").join(",");
  const rows = await db.all(`SELECT request_id, COUNT(DISTINCT business_id) AS n FROM (
         SELECT request_id, business_id FROM inspection WHERE request_id IN (${marks})
         UNION SELECT request_id, business_id FROM quote WHERE request_id IN (${marks}) AND status IN ('sent','accepted','not_selected')
       ) x GROUP BY request_id`, ...requestIds, ...requestIds) as { request_id: string; n: number | string }[];
  return Object.fromEntries(rows.map((r) => [r.request_id, Number(r.n)]));
}
