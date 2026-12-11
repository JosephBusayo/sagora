"use client";

import { CheckFirst } from "@/components/app/CheckFirst";
import { useSafely } from "@/components/app/safely";
import { useModal } from "@/components/app/useModal";
import { FormNotice } from "@/components/app/FormNotice";
import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { Field } from "@/components/auth/Field";
import { specsFor } from "@/lib/specs";
import { MACHINE_ONLY_FAMILIES, attachmentGroupsFor, categoryOf, equipmentGroups, familyOf, kindLabelOf, mountsOn, typesFor, type AssetCategory } from "@/lib/catalogue";
import { saveAsset } from "@/app/(platform)/provider/(app)/equipment/actions";
import type { FormState } from "@/lib/auth-flows";
import type { AssetView } from "./EquipmentList";
import { MachinePhotos } from "./MachinePhotos";
import { clearDraft, restoreDraft, saveDraft } from "@/components/app/draft";
import { StepBars, useSteps } from "@/components/app/Steps";
import { ModalClose } from "@/components/app/ModalClose";

type Option = { id: string; label: string };

/** Which step of Add machine each field is on, so a server error opens the right one. */
const STEP_OF: Record<string, number> = {
  kind: 0, variant: 0, brand: 0, model: 0, year: 0, identifier: 0, serialStatus: 0, assetRef: 0,
  ownership: 0, notes: 0, lessor: 0, leaseFrom: 0, leaseTo: 0, leaseNotes: 0,
  horsepower: 1, implements: 1, services: 1, attachments: 1, pairWith: 1, location: 1, custodian: 1,
  availability: 2, photo: 2, photo2: 2, condition: 2, conditionNote: 2,
};

/**
 * Where a refused field lives.
 *
 * The specifications are named for the spec they carry — `spec_power`, `spec_hitch` — so a map
 * of fixed names could never match them. It did not: a machine refused for a missing horsepower
 * came back to a form that said nothing, because the reason was rendered on a step that was
 * hidden. They are all on step two.
 */
const stepOf = (field: string) => (field.startsWith("spec_") ? 1 : STEP_OF[field]);

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" formNoValidate className="button" disabled={pending} aria-busy={pending}>
      {pending ? "Saving…" : label}
    </button>
  );
}

function Chips({ name, legend, options, checked, type, error }: {
  name: string; legend: string; options: Option[]; checked: string[]; type: "checkbox" | "radio"; error?: string;
}) {
  return (
    <fieldset className={`chips${error ? " field--invalid" : ""}`}>
      <legend className="field__label">{legend}</legend>
      <div className="chips__row">
        {options.map((o) => (
          <label key={o.id} className="chip">
            <input type={type} name={name} value={o.id} defaultChecked={checked.includes(o.id)} />
            <span className="chip__icon" aria-hidden="true" />
            {o.label}
          </label>
        ))}
      </div>
      {error ? <p className="field__error">{error}</p> : null}
    </fieldset>
  );
}

/**
 * Add machine, in the design's three steps, and Edit details, as one page. All three steps are
 * one form: the steps only show and hide fields, so nothing typed is lost moving between them,
 * and the server checks everything once at the end.
 */
export function AssetModal({ asset, category: asked = "machine", machines = [], services, availability, serialStates, submissionKey, onClose }: {
  asset: AssetView | null;
  /**
   * Which list a new item goes on. Machines and equipment are two lists (design note, 8 Dec
   * 2026); an existing item's list is read from its kind, so this only matters when adding.
   */
  category?: AssetCategory;
  /** The provider's machines, so new equipment can say which of them can pull or carry it. */
  machines?: readonly { id: string; name: string; kind: string }[];
  services: Option[]; availability: Option[];
  /** Passed in rather than imported: lib/equipment is server-only and this is a client component. */
  serialStates: Option[];
  /**
   * Made once by the server when the page was drawn and sent with every attempt.
   *
   * "A retry must not create a duplicate" (A16). A provider on a bad connection who presses Add
   * twice — or whose first attempt timed out after the row was written — gets one machine, because
   * the key is unique in the database and the second insert finds the first. The request form has
   * worked this way since migration 011; the equipment form had nothing, and two taps made two
   * tractors.
   */
  submissionKey?: string;
  onClose: () => void;
}) {
  const [state, action] = useActionState(useSafely(saveAsset), {} as FormState);
  // Two questions, not one list of thirty-one things (Karim, 29 Nov 2026). First which machine
  // this is, then which type of that machine — and the type is what decides the kind underneath,
  // so a combine and a reaper are two answers about a harvester rather than two separate things
  // to own. Which specifications to ask for, and what can be hitched to it, both follow the kind.
  const category: AssetCategory = asset ? categoryOf(asset.kind) : asked;
  const isEquipment = category === "equipment";
  const noun = isEquipment ? "equipment" : "machine";
  const [family, setFamily] = useState(asset ? familyOf(asset.kind) : isEquipment ? "implement" : "");
  const [kind, setKind] = useState(asset?.kind ?? "");
  const [variant, setVariant] = useState(asset?.variant ?? "");
  const types = typesFor(family);
  // One value for the pair, because a type is a kind and a size together.
  const typeValue = kind ? `${kind}|${variant}` : "";
  const attachmentGroups = attachmentGroupsFor(kind);
  const fitted = new Set(asset?.attachments ?? []);
  // Lease fields only exist on a leased machine, and the handover says Owned or Leased has no
  // default — a provider has to say which.
  const [ownership, setOwnership] = useState(asset?.ownership ?? "");
  const [serialStatus, setSerialStatus] = useState<string>(asset?.serialStatus ?? "recorded");
  const ref = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const close = useModal(ref, onClose);
  const done = Boolean(state.notice);
  const editing = Boolean(asset);
  const e = state.fieldErrors ?? {};
  const steps = useSteps({ count: 3, fieldStep: stepOf, fieldErrors: e, single: editing });
  const { step, stepError } = steps;
  const v = state.values ?? {};
  const val = (k: string, fallback = "") => v[k] ?? fallback;

  useEffect(() => {
    if (done) {
      const t = setTimeout(onClose, 900);
      return () => clearTimeout(t);
    }
  }, [done, onClose]);

  // Moving on checks only what this step asks for; the server checks it all again.
  const next = () => steps.next(() => {
    const fd = new FormData(form.current!);
    // A lease that ends before it starts stops here, at the step it is typed on, rather than after
    // photos on the last step (Karim, 9 Dec 2026). The server refuses it again either way.
    const leaseFrom = String(fd.get("leaseFrom") ?? "");
    const leaseTo = String(fd.get("leaseTo") ?? "");
    const reversedLease = fd.get("ownership") === "leased" && leaseFrom && leaseTo && leaseTo < leaseFrom;
    return step === 0
      ? (!fd.get("kind") ? "Choose the equipment type" : !String(fd.get("brand") ?? "").trim() ? "Enter the brand" : !String(fd.get("model") ?? "").trim() ? "Enter the model"
        : fd.get("ownership") === "leased" && !leaseTo ? "Enter the date the lease ends"
        : reversedLease ? "The lease cannot end before it starts" : "")
      : fd.getAll("services").length === 0 ? "Choose what this equipment is used for"
      // The server refuses a machine without its critical specifications. Asked here too, so
      // nobody adds photos on the last step only to be sent back to this one (sign-up sweep,
      // 8 Dec 2026).
      : missingSpec(fd);
  });
  const missingSpec = (fd: FormData) => {
    const spec = specsFor(kind).find((s) => s.critical && !String(fd.get(`spec_${s.id}`) ?? "").trim());
    return spec ? `Enter the ${spec.label.toLowerCase()}: without it this ${noun} cannot be put on a job` : "";
  };

  const shown = steps.shown;
  const legacyBrand = asset && !asset.brand && !asset.model ? asset.name : asset?.brand ?? "";

  /**
   * "Drafts and uploads must survive a dropped connection."
   *
   * Only while adding. Restoring a half-typed edit over a machine that is already on the register
   * would be worse than losing it: a provider would not know which fields were theirs and which
   * were a week-old draft, and the saved values are the ones the business actually runs on.
   *
   * Photographs are deliberately not kept — they are megabytes of base64 and localStorage is a few
   * megabytes in total, so saving one would evict the text that matters. The picker keeps its own
   * selection while the window is open, which covers the reload case for everything but the file.
   */
  // One draft per list, so a half-typed plough never turns up in Add machine.
  const draftKey = editing ? null : isEquipment ? "sagora:implement-draft" : "sagora:equipment-draft";
  // Equipment names the machines it goes on. Only machines it can physically be hitched to are
  // offered; whether this plough suits that tractor is still judged per service, later.
  const pullers = isEquipment && kind ? machines.filter((m) => mountsOn(kind, m.kind)) : [];
  useEffect(() => {
    if (draftKey && form.current) restoreDraft(draftKey, form.current);
    // Runs again as the step and the kind change, because that is when the fields that depend on
    // them come into existence. Restoring only ever fills an empty field, so repeating is harmless.
  }, [draftKey, step, kind, ownership]);
  const remember = () => { if (draftKey && form.current) saveDraft(draftKey, form.current); };

  useEffect(() => {
    // Saved, so the draft has done its job. Cleared on the notice rather than on submit: a submit
    // that the server then refuses still needs the answers.
    if (done && draftKey) clearDraft(draftKey);
  }, [done, draftKey]);

  return (
    <div className="modal-backdrop" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) close(); }}>
      <div className="modal modal--asset" role="dialog" aria-modal="true" aria-labelledby="asset-title" ref={ref}>
        <ModalClose onClose={onClose} />
        <div className="modal__head modal__head--center">
          <h2 id="asset-title">{editing ? "Edit details" : isEquipment ? "Add equipment" : "Add machine"}</h2>
          <p>{editing ? `Edit details about your ${noun}` : `Tell us about your ${noun}`}</p>
        </div>
        <form ref={form} action={action} className="form-soft"
          // Every keystroke and every chip, rather than only on moving between steps: the provider
          // who loses signal mid-field is the one this is for.
          onInput={remember} onChange={remember}>
          <CheckFirst title={`Check the ${noun} details`} action={editing ? "Save changes" : isEquipment ? "Add equipment" : "Add machine"} />
          {asset ? <input type="hidden" name="id" value={asset.id} /> : null}
          {!asset && submissionKey ? <input type="hidden" name="submissionKey" value={submissionKey} /> : null}
          {asset ? <input type="hidden" name="ownership" value={asset.ownership} /> : null}
          {asset ? <input type="hidden" name="notes" value={asset.notes} /> : null}

          <div className="form-step" hidden={!shown(0)}>
            {isEquipment ? (
              /* Equipment is one question, grouped by what the work is for: there is no family to
                 choose first, because every piece of equipment is an implement. */
              <div className={`field${e.kind || e.variant ? " field--invalid" : ""}`}>
                <label className="field__label" htmlFor="a-type">What equipment is it?</label>
                <div className="field__box">
                  <select id="a-type" name="machineType" className="field__input" value={typeValue}
                    onChange={(ev) => {
                      const [k, ...rest] = ev.target.value.split("|");
                      setKind(k);
                      setVariant(rest.join("|"));
                    }}>
                    <option value="">Select equipment</option>
                    {equipmentGroups().map((g) => (
                      <optgroup key={g.label} label={g.label}>
                        {g.types.map((t) => <option key={`${t.kind}|${t.variant}`} value={`${t.kind}|${t.variant}`}>{t.label}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </div>
                {e.kind ? <p className="field__error">{e.kind}</p> : null}
                {e.variant ? <p className="field__error">{e.variant}</p> : null}
              </div>
            ) : (
            <div className="field">
              <label className="field__label" htmlFor="a-family">What machine is it?</label>
              <div className="field__box">
                {/* Named so the "check first" panel reads it back. The server takes the kind and
                    the variant from the hidden fields below and ignores these two. */}
                <select id="a-family" name="machineFamily" className="field__input" value={family}
                  onChange={(ev) => { setFamily(ev.target.value); setKind(""); setVariant(""); }}>
                  <option value="">Select a machine</option>
                  {/* An item registered before the split as an implement keeps its family here,
                      so editing it still shows what it is. */}
                  {(family === "implement" ? [{ id: "implement", label: "Implement or attachment" }, ...MACHINE_ONLY_FAMILIES] : MACHINE_ONLY_FAMILIES)
                    .map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                </select>
              </div>
            </div>
            )}

            {/* The type within that machine: a tracked combine, a reaper-binder, a 3-disc plough.
                It carries the kind and the size together, because one decides the other. */}
            {family && !isEquipment ? (
              <div className={`field${e.kind || e.variant ? " field--invalid" : ""}`}>
                <label className="field__label" htmlFor="a-type">
                  {family === "implement" ? "Which implement is it?" : "Which type?"}
                </label>
                <div className="field__box">
                  <select id="a-type" name="machineType" className="field__input" value={typeValue}
                    onChange={(ev) => {
                      const [k, ...rest] = ev.target.value.split("|");
                      setKind(k);
                      setVariant(rest.join("|"));
                    }}>
                    <option value="">Select</option>
                    {types.map((t) => <option key={`${t.kind}|${t.variant}`} value={`${t.kind}|${t.variant}`}>{t.label}</option>)}
                  </select>
                </div>
                {e.kind ? <p className="field__error">{e.kind}</p> : null}
                {e.variant ? <p className="field__error">{e.variant}</p> : null}
              </div>
            ) : null}
            {/* What is actually sent and stored: unchanged, so every service rule, pairing and
                machine already on the register keeps the meaning it had. */}
            <input type="hidden" name="kind" value={kind} />
            <input type="hidden" name="variant" value={variant} />
            <Field name="brand" label="Brand" placeholder="eg: CAT" defaultValue={val("brand", legacyBrand)} error={e.brand} />
            <Field name="model" label="Model" placeholder="eg: 5075E" defaultValue={val("model", asset?.model ?? "")} error={e.model} />
            <Field name="year" label="Year (optional)" placeholder="eg: 2022" inputMode="numeric" required={false} defaultValue={val("year", asset?.year ?? "")} error={e.year} />
            {/* Required now that a quote names specific machines: a farmer accepting one is
                committing this exact machine, so it has to be identifiable. */}
            <Field name="identifier" label="Registration or serial number" placeholder="Tells two identical pieces of equipment apart"
              required={serialStatus === "recorded"}
              defaultValue={val("identifier", asset?.identifier ?? "")} error={e.identifier}
              hint="The number stamped on the machine itself, or its plate. Sagora uses it to tell two identical machines apart and to check the same machine is not registered twice by two businesses." />

            {/* "Missing or unreadable machine serials permit draft saving and review only."
                Saying so is allowed; it just means the machine cannot be quoted until somebody at
                Sagora has looked at it. */}
            <div className={`field${e.serialStatus ? " field--invalid" : ""}`}>
              <label className="field__label" htmlFor="a-serial-status">Is that number readable on the machine?</label>
              <div className="field__box">
                <select id="a-serial-status" name="serialStatus" className="field__input"
                  value={serialStatus} onChange={(ev) => setSerialStatus(ev.target.value)}>
                  {serialStates.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                </select>
              </div>
              {e.serialStatus ? <p className="field__error">{e.serialStatus}</p> : serialStatus !== "recorded" ? (
                <p className="field__helper">
                  You can register it and we will review it. Until then this machine cannot be put on a quote.
                </p>
              ) : null}
            </div>

            <Field name="assetRef" label="Your own reference for it (optional)" placeholder="eg: FFSL-014"
              required={false} defaultValue={val("assetRef", asset?.assetRef ?? "")} error={e.assetRef}
              hint="Whatever you already call this machine in your own records — a yard number, a fleet code, a nickname. Sagora shows it back to you on jobs and reports so you can recognise the machine at a glance. Nobody outside your business sees it." />

            {/* Owned or Leased with no default, per the handover. On an edit the existing value is
                posted by the hidden field above, so this only appears when registering. */}
            {!asset ? (
              <div className={`field${e.ownership ? " field--invalid" : ""}`}>
                <label className="field__label" htmlFor="a-ownership">Do you own it or lease it?</label>
                <div className="field__box">
                  <select id="a-ownership" name="ownership" className="field__input"
                    value={ownership} onChange={(ev) => setOwnership(ev.target.value)}>
                    <option value="">Choose one</option>
                    <option value="owned">Owned</option>
                    <option value="leased">Leased</option>
                  </select>
                </div>
                {e.ownership ? <p className="field__error">{e.ownership}</p> : null}
              </div>
            ) : null}

            {ownership === "leased" ? (
              <>
                <Field name="lessor" label="Who owns it" placeholder="The lessor, where that is not you"
                  required={false} defaultValue={val("lessor", asset?.lessor ?? "")} error={e.lessor} />
                <div className="form-row">
                  <div className={`field${e.leaseFrom ? " field--invalid" : ""}`}>
                    <label className="field__label" htmlFor="a-lease-from">You can use it from</label>
                    <div className="field__box">
                      <input id="a-lease-from" name="leaseFrom" type="date" className="field__input"
                        defaultValue={val("leaseFrom", asset?.leaseFrom ?? "")} suppressHydrationWarning />
                    </div>
                    {e.leaseFrom ? <p className="field__error">{e.leaseFrom}</p> : null}
                  </div>
                  <div className={`field${e.leaseTo ? " field--invalid" : ""}`}>
                    <label className="field__label" htmlFor="a-lease-to">until</label>
                    <div className="field__box">
                      <input id="a-lease-to" name="leaseTo" type="date" className="field__input"
                        defaultValue={val("leaseTo", asset?.leaseTo ?? "")} suppressHydrationWarning />
                    </div>
                    {e.leaseTo ? <p className="field__error">{e.leaseTo}</p>
                      : <p className="field__helper">Work cannot be quoted past this day.</p>}
                  </div>
                </div>
                <Field name="leaseNotes" label="Any restrictions (optional)" placeholder="eg: not for hire outside Bombali"
                  required={false} defaultValue={val("leaseNotes", asset?.leaseNotes ?? "")} error={e.leaseNotes} />
              </>
            ) : null}
          </div>

          <div className="form-step" hidden={!shown(1)}>
            {/* Horsepower is asked for once, as a specification, further down: it used to be here
                as well, and a figure asked for twice is a figure that disagrees with itself
                (Joseph, 25 Nov 2026). The free-text "implements" line is replaced by the tick
                list below, which the server can actually read. */}
            {attachmentGroups.length > 0 ? (
              <fieldset className="field asset-attachments">
                <legend className="field__label">What this machine can take</legend>
                <p className="field__helper">
                  Tick the implements it can be fitted with. Whether one particular plough fits
                  this particular tractor is checked separately, machine by machine.
                </p>
                {attachmentGroups.map((group) => (
                  <div key={group.label} className="asset-attachments__group">
                    <p className="field__label field__label--soft">{group.label}</p>
                    <div className="setup__checks">
                      {group.kinds.map((k) => (
                        <label key={k} className="setup__check">
                          <input type="checkbox" name="attachments" value={k} defaultChecked={fitted.has(k)} />
                          <span>{kindLabelOf(k)}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </fieldset>
            ) : null}
            {isEquipment && !editing && kind ? (
              <fieldset className="field asset-attachments">
                <legend className="field__label">Which machines can pull or carry it?</legend>
                {pullers.length > 0 ? (
                  <>
                    <div className="setup__checks">
                      {pullers.map((m) => (
                        <label key={m.id} className="setup__check">
                          <input type="checkbox" name="pairWith" value={m.id} />
                          <span>{m.name}</span>
                        </label>
                      ))}
                    </div>
                    <p className="field__helper">
                      Sagora records each one as needing a check, not as approved: whether it fits that
                      machine is confirmed per service before it goes on a job.
                    </p>
                  </>
                ) : (
                  <p className="field__helper">
                    None of your machines can take this yet. You can still add it, and pair it with a
                    machine once that machine is on your register.
                  </p>
                )}
              </fieldset>
            ) : null}
            <Chips name="services" legend="Services" type="checkbox" options={services}
              checked={(v.services ?? asset?.services.join(",") ?? "").split(",").filter(Boolean)} error={e.services} />

            {/* Only the specifications this kind actually has. A drum seeder is never asked for a
                PTO speed, and a tractor is never asked for a working width. */}
            {kind ? (
              <fieldset className="field asset-specs">
                <legend className="field__label">Specifications</legend>
                {specsFor(kind).map((spec) => (
                  <div key={spec.id} className={`field${e[`spec_${spec.id}`] ? " field--invalid" : ""}`}>
                    <label className="field__label" htmlFor={`a-spec-${spec.id}`}>
                      {spec.label}{spec.unit ? ` (${spec.unit})` : ""}{spec.critical ? " (required)" : " (optional)"}
                    </label>
                    <div className="field__box">
                      {spec.kind === "choice" ? (
                        <select key={val(`spec_${spec.id}`, asset?.specs?.[spec.id] ?? "")} id={`a-spec-${spec.id}`} name={`spec_${spec.id}`} className="field__input"
                          defaultValue={val(`spec_${spec.id}`, asset?.specs?.[spec.id] ?? "")}>
                          <option value="">Not known</option>
                          {(spec.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                        </select>
                      ) : (
                        <input id={`a-spec-${spec.id}`} name={`spec_${spec.id}`} className="field__input"
                          inputMode={spec.kind === "number" ? "decimal" : undefined}
                          defaultValue={val(`spec_${spec.id}`, asset?.specs?.[spec.id] ?? "")} />
                      )}
                    </div>
                    {e[`spec_${spec.id}`] ? <p className="field__error">{e[`spec_${spec.id}`]}</p>
                      : spec.hint ? <p className="field__helper">{spec.hint}</p> : null}
                  </div>
                ))}
                <p className="field__helper">
                  Anything marked without &ldquo;optional&rdquo; has to be recorded before this machine can go on a quote:
                  without it nobody can check what it fits.
                </p>
              </fieldset>
            ) : null}

            {/* "Last confirmed physical location, timestamp and updater. Coverage districts are
                separate" — this is the yard, not where the business works. */}
            <Field name="location" label="Where it is kept (optional)" placeholder="eg: Makeni yard"
              required={false} defaultValue={val("location", asset?.location ?? "")} error={e.location} />
            <Field name="custodian" label="Who has it (optional)" placeholder="The person it is with right now"
              required={false} defaultValue={val("custodian", asset?.custodian ?? "")} error={e.custodian} />
          </div>

          <div className="form-step" hidden={!(editing || step === 2)}>
            <MachinePhotos
              names={["photo", "photo2"]}
              current={[asset?.photo ?? null, asset?.gallery?.[0]?.src ?? null]}
              label={editing ? "Photos (optional)" : `Photos of your ${noun}`}
              helper="One of the whole machine and one of the plate or the implement on the back is plenty. Sagora's reviewer sees both."
            />
            {e.photo ? <p className="field__error">{e.photo}</p> : null}
          </div>

          {!editing ? (
            <div className="form-step" hidden={step !== 2}>
              <Chips name="availability" legend="Availability status" type="radio" options={availability}
                checked={[val("availability", "available")]} error={e.availability} />
            </div>
          ) : null}

          {stepError ? <p className="notice notice--error" role="alert">{stepError}</p> : null}
          {state.error ? <p className="notice notice--error" role="alert">{state.error}</p> : null}
          <FormNotice state={state} />

          {!editing ? <StepBars step={step} count={3} /> : null}

          <div className="form-actions">
            <button type="button" className="button button--soft" onClick={step > 0 && !editing ? steps.back : onClose}>
              {step > 0 && !editing ? "Back" : "Cancel"}
            </button>
            {editing || step === 2
              ? <Submit label={editing ? "Save changes" : isEquipment ? "Add equipment" : "Add machine"} />
              : <button type="button" className="button" onClick={next}>Continue</button>}
          </div>
        </form>
      </div>
    </div>
  );
}
