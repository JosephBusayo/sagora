"use client";

import { useState } from "react";
import { PendingButton } from "@/components/app/PendingButton";
import { addAreaAction } from "@/app/(platform)/provider/(app)/settings/actions";

type Option = { id: string; label: string };

/**
 * Asks to work in one more district, offering only what is actually left to ask for.
 *
 * Joseph, 25 Nov 2026: "services they have already selected should not appear again as available
 * options". Which services those are depends on the district, so this has to react to the
 * district being chosen — hence a client component rather than the static list that was here
 * before. A district where all three are already covered is not offered at all: there is nothing
 * to send for review, and offering it only produces "you already work there".
 *
 * The server refuses a duplicate pair too (`askForAreas`, which inserts ON CONFLICT DO NOTHING
 * and reports how many were really added). This is the half that stops a provider asking.
 */
export function AddArea({ districts, services, covered }: {
  districts: readonly string[];
  services: readonly Option[];
  /** For each district, the service ids already covered or awaiting review there. */
  covered: Record<string, string[]>;
}) {
  const left = (district: string) => services.filter((s) => !(covered[district] ?? []).includes(s.id));
  const open = districts.filter((d) => left(d).length > 0);
  const [district, setDistrict] = useState("");
  const remaining = district ? left(district) : [];

  if (open.length === 0) {
    return (
      <p className="field__helper work-areas__full">
        You cover every service Sagora offers in all three districts. There is nothing left to add.
      </p>
    );
  }

  return (
    <form action={addAreaAction} className="form-soft work-areas__add">
      <div className="field">
        <label className="field__label" htmlFor="area-district">Add a district</label>
        <div className="field__box">
          <select id="area-district" name="district" className="field__input" required
            value={district} onChange={(e) => setDistrict(e.target.value)}>
            <option value="">Select a district</option>
            {open.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
      </div>
      <fieldset className="field setup__services">
        <legend className="field__label">Services there</legend>
        {district === "" ? (
          <p className="field__helper">Choose a district first, and the services you can still add there will appear.</p>
        ) : (
          <div className="setup__checks">
            {remaining.map((s) => (
              <label key={s.id} className="setup__check">
                <input type="checkbox" name="services" value={s.id} />
                <span>{s.label}</span>
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <PendingButton className="button button--inline" disabled={district === ""}>Send for review</PendingButton>
    </form>
  );
}
