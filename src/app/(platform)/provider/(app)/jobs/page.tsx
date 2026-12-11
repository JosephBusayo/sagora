import { FilterPill } from "@/components/app/FilterPill";
import { FilterAutoSubmit } from "@/components/requests/FilterAutoSubmit";
import { SERVICES } from "@/lib/business";
import type { Metadata } from "next";
import Link from "next/link";
import { requireWorkspace } from "@/lib/guard";
import { Shell, PageHead } from "@/components/app/Shell";
import { PAGE_LENGTH, Pager, pageOf } from "@/components/app/Pager";
import { districtLabel } from "@/lib/business";
import { serviceLabel } from "@/lib/requests";
import { getAsset, selectableAssets } from "@/lib/equipment";
import { listMembers } from "@/lib/team";
import { AWAITING_PAYMENT_LABEL, dispatchBlockers, JOB_STATUS_LABEL, READY_CHECKS, atRiskAssets, listJobs, machineChanges, type JobStatus } from "@/lib/jobs";
import { flagsForJob, openOnly } from "@/lib/flags";
import { allocationFor, sharePercent } from "@/lib/revenue";
import { JobsList, type JobView } from "@/components/jobs/JobsList";
import { ZONE } from "@/lib/zone";

export const metadata: Metadata = { title: "Jobs" };
export const dynamic = "force-dynamic";

type Filters = { page?: string; service?: string; district?: string; status?: string; open?: string };

const fmt = (iso: string | null) =>
  iso ? new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: ZONE }) : null;

const stamp = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: ZONE }) : null;

export default async function Page({ searchParams }: { searchParams: Promise<Filters> }) {
  const { user, business, permission } = await requireWorkspace();
  const sp = await searchParams;
  const all = await listJobs(business.id);
  const districts = [...new Set(all.map((j) => j.district))].sort();
  const shown = all.filter((j) =>
    (!sp.service || j.service === sp.service) && (!sp.district || j.district === sp.district) && (!sp.status || j.status === sp.status),
  );
  // A search suggestion links to ?open=REF: show the page that job is on.
  const openAt = sp.open && !sp.page ? shown.findIndex((j) => j.reference === sp.open) : -1;
  const paged = pageOf(shown, openAt >= 0 ? String(Math.floor(openAt / PAGE_LENGTH) + 1) : sp.page);
  const members = await listMembers(business.id);
  const available = await selectableAssets(business.id);

  const jobs: JobView[] = await Promise.all(
    paged.rows.map(async (j) => {
    const names = await Promise.all(
      j.assetIds.map(async (id) => (await getAsset(business.id, id))?.name ?? "Equipment"),
    );
    return {
      id: j.id,
      reference: j.reference,
      service: j.service,
      serviceLabel: serviceLabel(j.service),
      district: districtLabel(j.district),
      village: j.village,
      acres: j.acres,
      status: j.status,
      // Accepted but unpaid is provisional, not "Scheduled" (R-02).
      statusLabel: j.awaitingPayment ? AWAITING_PAYMENT_LABEL : JOB_STATUS_LABEL[j.status as JobStatus],
      awaitingPayment: j.awaitingPayment,
      startDate: fmt(j.startDate),
      endDate: fmt(j.endDate),
      assetNames: names,
      operatorName: members.find((m) => m.id === j.operatorId)?.name ?? null,
      atRisk: await atRiskAssets(business.id, j),
      // "A new blocking fault must flag existing bookings for action rather than cancelling them
      // silently." This is where the provider finds the action waiting for them.
      flags: openOnly(await flagsForJob(j.id)).map((f) => ({ id: f.id, cause: f.cause, reason: f.reason })),
      // Everything that would stop the machine leaving the yard, in the words the server would use
      // to refuse it, so the screen and the server cannot say different things.
      blockers: await dispatchBlockers(business.id, j.id),
      allocation: await (async () => {
        const a = await allocationFor(j.id, j.assetIds);
        return {
          stated: a.stated,
          shares: a.shares.map((sh) => ({
            equipmentId: sh.equipmentId,
            // The same lookup the Committed line uses, so a share is labelled with the name the
            // provider just read two lines above it.
            name: names[j.assetIds.indexOf(sh.equipmentId)] ?? "Equipment",
            percent: sharePercent(sh.shareBp),
          })),
        };
      })(),
      privateCustomer: j.privateCustomer,
      changes: (await machineChanges(j.id)).map((c) => `${fmt(c.at.slice(0, 10))}: ${c.detail}`),
      reportedAcres: j.reportedAcres,
      checks: READY_CHECKS.map((c) => ({ id: c.id, label: c.label, done: j.readyChecks.includes(c.id) })),
      mobilisedAt: stamp(j.mobilisedAt),
      startedAt: stamp(j.startedAt),
      workNote: j.workNote,
      concern: j.concern,
      schedule: {
        startDate: j.startDate ?? "",
        endDate: j.endDate ?? "",
        operatorId: j.operatorId ?? "",
        assetIds: j.assetIds,
      },
    };
    }),
  );

  // Machines already on this job stay choosable even if a fault appeared, so the plan is visible.
  const onJobs = new Set(jobs.flatMap((j) => j.schedule.assetIds));
  const assetOptions = [
    ...available.map((a) => ({ id: a.id, label: a.name })),
    ...(await Promise.all(
      [...onJobs]
        .filter((id) => !available.some((a) => a.id === id))
        .map(async (id) => ({ id, label: `${(await getAsset(business.id, id))?.name ?? "Equipment"} (unavailable)` })),
    )),
  ];

  return (
    <Shell crumb={{ label: "Jobs", icon: "jobs" }} user={{ name: user.name }}>
      <PageHead
        title="My Jobs"
        subtitle="View and manage the jobs you have been assigned"
        action={
          <div className="head-actions">
            <p className="jobs-links">
              <Link href="/provider/jobs/schedule">Schedule</Link>
              {permission !== "view_jobs" ? <Link href="/provider/jobs/new">Add a private job</Link> : null}
            </p>
            <form className="filters" method="get">
              <FilterPill name="service" label="Service" value={sp.service} icon="/icons/service.svg"
                options={[{ value: "", label: "All services" }, ...SERVICES.map((s) => ({ value: s.id, label: s.label }))]} />
              <FilterPill name="district" label="District" value={sp.district} icon="/icons/pin.svg"
                options={[{ value: "", label: "All districts" }, ...districts.map((d) => ({ value: d, label: districtLabel(d) }))]} />
              <FilterPill name="status" label="Status" value={sp.status} icon="/icons/status.svg"
                options={[{ value: "", label: "Status" }, ...Object.entries(JOB_STATUS_LABEL).map(([value, label]) => ({ value, label }))]} />
              <noscript><button type="submit" className="button button--inline">Apply</button></noscript>
              <FilterAutoSubmit />
            </form>
          </div>
        }
      />
      <JobsList
        jobs={jobs}
        assets={assetOptions}
        operators={members.map((m) => ({ id: m.id, label: [m.name, m.skills, m.awayFrom ? `away ${m.awayFrom} to ${m.awayTo}` : ""].filter(Boolean).join(" · ") }))}
        canEdit={permission !== "view_jobs"}
        initialOpen={sp.open}
      />
      <Pager page={paged.page} pages={paged.pages} path="/provider/jobs" />
    </Shell>
  );
}
