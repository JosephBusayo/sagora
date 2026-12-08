"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { AssetModal } from "@/components/equipment/AssetModal";
import type { AssetView } from "@/components/equipment/EquipmentList";
import { Icon } from "@/components/app/Icon";
import type { AssetCategory } from "@/lib/catalogue";

type Option = { id: string; label: string };

/**
 * Registering the first machine, during setup rather than after approval.
 *
 * Karim, 28 Nov 2026: a provider must register at least one machine before their application can
 * be reviewed. The reason is the one below it on the same list — the services a provider offers
 * are limited to what their machines can actually do — and that check has nothing to work with
 * until a machine exists. Asking afterwards produced applications offering ploughing by a
 * business with no plough.
 *
 * The form itself is Add machine, unchanged and imported: the same three steps, the same
 * validation, the same photos. Setting up a business and adding a machine later should not be
 * two different experiences of the same task.
 *
 * It goes through a portal because setup is one long form and a form inside a form is not valid
 * HTML. The modal is fixed to the viewport anyway, so where it sits in the tree changes nothing
 * anybody sees.
 */
export function MachinesStep({ category = "machine", items, machines, services, availability, serialStates, submissionKey }: {
  /** Machines are required here; equipment is optional and listed second (design note, 8 Dec 2026). */
  category?: AssetCategory;
  /** What is already on this list. */
  items: { id: string; name: string; kindLabel: string; variant: string }[];
  /** The machines registered so far, so new equipment can name the ones it goes on. */
  machines: { id: string; name: string; kind: string }[];
  services: Option[]; availability: Option[]; serialStates: Option[];
  submissionKey: string;
}) {
  const [adding, setAdding] = useState(false);

  return (
    <section className="setup__machines" aria-labelledby={`${category}-title`}>
      <h2 id={`${category}-title`}>{category === "equipment" ? "Your equipment" : "Your machines"}</h2>
      {category === "equipment" ? (
        <p className="field__helper">
          Optional. Ploughs, harrows, trailers and anything else that goes on a machine. You can also
          add these later.
        </p>
      ) : (
        <p className="field__helper">
          Add at least one machine before you send this for review. The services you can offer
          depend on what you have, so this comes first.
        </p>
      )}

      {items.length ? (
        <ul className="doc-list">
          {items.map((m) => (
            <li key={m.id}>
              <span>
                {m.name} — {m.kindLabel}{m.variant ? `, ${m.variant}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="field__helper">{category === "equipment" ? "No equipment added yet." : "No machines added yet."}</p>
      )}

      <button type="button" className="button button--ghost" onClick={() => setAdding(true)}>
        <Icon name="plus" size={20} />
        {category === "equipment" ? "Add equipment" : "Add machine"}
      </button>

      {adding && typeof document !== "undefined"
        ? createPortal(
            <AssetModal
              asset={null}
              category={category}
              machines={machines}
              services={services}
              availability={availability}
              serialStates={serialStates}
              submissionKey={submissionKey}
              onClose={() => setAdding(false)}
            />,
            document.body,
          )
        : null}
    </section>
  );
}

export type { AssetView };
