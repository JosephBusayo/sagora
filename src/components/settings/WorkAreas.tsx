import { PendingButton } from "@/components/app/PendingButton";
import { OPERATING_DISTRICTS, SERVICES, districtLabel } from "@/lib/business";
import type { CoverageRow } from "@/lib/coverage";
import { dropAreaAction } from "@/app/(platform)/provider/(app)/settings/actions";
import { AddArea } from "./AddArea";

const label = (id: string) => SERVICES.find((s) => s.id === id)?.label ?? id;

/** UC04: every district the business takes requests from, and for which services. New ones wait for review. */
export function WorkAreas({ rows, canEdit }: { rows: CoverageRow[]; canEdit: boolean }) {
  const districts = [...new Set(rows.map((r) => r.district))];
  return (
    <section className="panel work-areas" id="areas" aria-labelledby="areas-title">
      <h2 className="quotes__heading" id="areas-title">Where you work</h2>
      <p className="field__helper">
        Requests reach you from these districts, for these services. Sagora checks a new district or service before
        requests start coming from it.
      </p>
      {/* A business that has chosen nowhere is shown nothing, which is easy to mistake for Sagora
          being quiet. Say so plainly: this is the one setting that decides whether work arrives. */}
      {districts.length === 0 ? (
        <p className="notice notice--warn" role="status">
          You have not chosen anywhere to work yet, so no requests can reach you. Add a district
          and the services you offer there.
        </p>
      ) : null}
      <ul className="work-areas__list">
        {districts.map((d) => (
          <li key={d} className="work-areas__district">
            <strong>{districtLabel(d)}</strong>
            <ul className="work-areas__services">
              {rows.filter((r) => r.district === d).map((r) => (
                <li key={r.service} className="work-areas__service">
                  <span>{label(r.service)}</span>
                  {r.status === "pending" ? <span className="pill pill--in_progress">Waiting for review</span> : null}
                  {canEdit ? (
                    <form action={dropAreaAction}>
                      <input type="hidden" name="district" value={r.district} />
                      <input type="hidden" name="service" value={r.service} />
                      <PendingButton className="work-areas__drop" aria-label={`Stop ${label(r.service)} in ${r.district}`}
                        confirm={`Stop ${label(r.service).toLowerCase()} in ${r.district}?`}
                        confirmBody="New requests from there stop at once. Quotes and jobs you already have are not changed."
                        confirmAction="Stop">Remove</PendingButton>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {canEdit ? (
        <AddArea
          districts={OPERATING_DISTRICTS}
          services={SERVICES}
          // Everything already covered or already asked for, so neither is offered again.
          covered={Object.fromEntries(OPERATING_DISTRICTS.map((d) =>
            [d, rows.filter((r) => r.district === d).map((r) => r.service)]))}
        />
      ) : null}
    </section>
  );
}
