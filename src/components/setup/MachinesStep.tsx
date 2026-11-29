"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { AssetModal } from "@/components/equipment/AssetModal";
import type { AssetView } from "@/components/equipment/EquipmentList";
import { Icon } from "@/components/app/Icon";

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
export function MachinesStep({ machines, kinds, services, availability, serialStates, submissionKey }: {
  machines: { id: string; name: string; kindLabel: string; variant: string }[];
  kinds: Option[]; services: Option[]; availability: Option[]; serialStates: Option[];
  submissionKey: string;
}) {
  const [adding, setAdding] = useState(false);

  return (
    <section className="setup__machines" aria-labelledby="machines-title">
      <h2 id="machines-title">Your machines</h2>
      <p className="field__helper">
        Add at least one machine before you send this for review. The services you can offer
        depend on what you have, so this comes first.
      </p>

      {machines.length ? (
        <ul className="doc-list">
          {machines.map((m) => (
            <li key={m.id}>
              <span>
                {m.name} — {m.kindLabel}{m.variant ? `, ${m.variant}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="field__helper">No machines added yet.</p>
      )}

      <button type="button" className="button button--ghost" onClick={() => setAdding(true)}>
        <Icon name="plus" size={20} />
        Add machine
      </button>

      {adding && typeof document !== "undefined"
        ? createPortal(
            <AssetModal
              asset={null}
              kinds={kinds}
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
