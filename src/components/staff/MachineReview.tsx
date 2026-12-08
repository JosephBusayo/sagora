import { PendingButton } from "@/components/app/PendingButton";
import { categoryOf } from "@/lib/catalogue";
import { describeSpecs } from "@/lib/specs";
import { SERVICES } from "@/lib/business";
import { reviewEquipmentAction } from "@/app/(platform)/staff/actions";
import type { ReviewItem } from "@/lib/equipment";

const serviceNames = (ids: string[]) => ids.map((s) => SERVICES.find((x) => x.id === s)?.label ?? s).join(", ");

/**
 * One machine as a reviewer needs to see it, with the decision attached.
 *
 * Pulled out of the equipment queue so the same card can appear inside a provider's application.
 * Part 6.1: "when an Admin opens a provider application, they should be able to inspect the
 * complete information submitted by the provider", machines and images included. Before this,
 * the machines a provider registered during setup sat in a separate list further up the page,
 * mixed in with everybody else's, so the one screen where somebody decides whether to approve a
 * business did not show the machines that business had submitted.
 *
 * Two places, one component, on purpose: a reviewer should not be deciding from a fuller picture
 * in one place than the other.
 */
export function MachineReview({ machine, showBusiness }: { machine: ReviewItem; showBusiness?: boolean }) {
  const m = machine;
  const facts = [
    // Which list it is on, so a reviewer knows whether they are looking at a machine or the
    // equipment that goes on one (design note, 8 Dec 2026).
    categoryOf(m.kind) === "equipment" ? "Equipment" : "Machine",
    m.variant || m.kindLabel,
    m.variant ? m.kindLabel : null,
    m.identifier ? `serial ${m.identifier}` : "no serial given",
    m.assetRef ? `their reference ${m.assetRef}` : null,
    m.services.length ? `for ${serviceNames(m.services)}` : null,
    m.attachments.length ? `takes ${m.attachments.join(", ").toLowerCase()}` : null,
    describeSpecs(m.kind, m.specs).map((x) => `${x.label}: ${x.value}`).join(", ") || null,
    `submitted ${m.submittedAt.slice(0, 10)}`,
  ].filter(Boolean);

  return (
    <li className="coverage-change">
      <span className="asset__fault-text">
        {showBusiness
          ? <><strong>{m.businessName}</strong> registered <strong>{m.name}</strong></>
          : <strong>{m.name}</strong>}
        <br />
        <span className="field__helper">{facts.join(" · ")}</span>
        {/* The photos themselves. A reviewer deciding whether a machine is real has to look at
            it, and a line saying "photo attached" is not looking at it. */}
        {m.photos.length > 0 ? (
          <span className="equipment-review__photos">
            {m.photos.map((photo) => (
              <a key={photo.id} href={photo.src} target="_blank" rel="noopener">
                {/* eslint-disable-next-line @next/next/no-img-element -- served from our own
                    staff-only route, which the image loader cannot read. */}
                <img src={photo.src} alt={`${m.name}, photo`} className="equipment-review__photo" />
              </a>
            ))}
          </span>
        ) : <span className="field__helper">No photo was attached.</span>}
        {m.notes ? <><br /><span className="field__helper">{m.notes}</span></> : null}
      </span>
      {/* Rejecting asks for a reason in the same breath: the provider has to be able to put it
          right, and "no" on its own sends them to the phone. */}
      <form action={reviewEquipmentAction} className="coverage-change__actions equipment-review__form">
        <input type="hidden" name="equipmentId" value={m.equipmentId} />
        <label className="field__label" htmlFor={`note-${m.equipmentId}`}>Reason, if you are rejecting it</label>
        <input id={`note-${m.equipmentId}`} name="note" className="field__input" maxLength={300}
          placeholder="eg: the serial in the photo does not match the one typed in" />
        <span className="coverage-change__actions">
          <PendingButton name="decision" value="reject" className="button button--soft button--inline">Reject</PendingButton>
          <PendingButton name="decision" value="approve" className="button button--inline">Approve</PendingButton>
        </span>
      </form>
    </li>
  );
}
