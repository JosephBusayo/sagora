"use client";

import { useActionState, useId, useRef, useState } from "react";
import { useSafely } from "@/components/app/safely";
import { FormNotice } from "@/components/app/FormNotice";
import { StepBars, useSteps } from "@/components/app/Steps";
import { saveSetup } from "@/app/(platform)/provider/setup/actions";
import type { FormState } from "@/app/(platform)/provider/actions";
import { Field } from "@/components/auth/Field";
import { Hint } from "@/components/app/Hint";
import { CheckFirst } from "@/components/app/CheckFirst";

type Initial = {
  name: string; phone: string; email: string; district: string; town: string;
  officeAddress: string; operatingDistricts: string[];
  services: string[]; description: string;
  businessType: string; authorisedName: string; authorisedRole: string; pricingBasis: string;
  includedCosts: string; depositTerms: string; cancellationTerms: string;
};
type Option = { id: string; label: string };
/** A service, and whether this business has the machines to do it. */
type ServiceOffer = Option & { ready: boolean; summary: string };

type Props = {
  initial: Initial; districts: readonly string[]; services: readonly ServiceOffer[];
  /** The districts Sagora works in. Not the same list as `districts`, which is for the office. */
  operatingDistricts: readonly string[];
  businessTypes: readonly Option[]; pricingBases: readonly Option[];
  /** Rendered inside step one, where the documents are asked for. */
  documents: React.ReactNode;
  /** Rendered inside step two, above the services the machines decide. */
  machines: React.ReactNode;
  /** Rendered at the end of step two: the account Sagora pays into, saved on its own form. */
  payout: React.ReactNode;
  machineCount: number;
};

/**
 * Which step each field is on, so a refusal from the server opens the step it happened on
 * rather than leaving somebody on a page with nothing wrong on it.
 */
const FIELD_STEP: Record<string, number> = {
  businessType: 0, name: 0, phone: 0, email: 0, authorisedName: 0, authorisedRole: 0,
  district: 0, town: 0, officeAddress: 0, documents: 0,
  operatingDistricts: 1, machines: 1, services: 1, payout: 1,
  pricingBasis: 1, includedCosts: 1, depositTerms: 1, cancellationTerms: 1, description: 1,
};

const STEPS = 2;

function Choice({ name, label, options, value, error, hint }: {
  name: string; label: string; options: readonly Option[]; value: string; error?: string; hint?: React.ReactNode;
}) {
  return (
    <div className={`field${error ? " field--invalid" : ""}`}>
      <label className="field__label" htmlFor={`s-${name}`}>
        {label}
        {hint ? <Hint htmlFor={`s-${name}`} label={`Help: ${label}`}>{hint}</Hint> : null}
      </label>
      <div className="field__box">
        <select key={value} id={`s-${name}`} name={name} className="field__input" defaultValue={value} aria-invalid={error ? true : undefined}>
          <option value="">Select</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </div>
      {error ? <p className="field__error">{error}</p> : null}
    </div>
  );
}

/**
 * Setting up a business, in two steps.
 *
 * Karim, 28 Nov 2026: one long page asking twenty questions at once was the thing providers gave
 * up on. It is now **who you are** and then **what you do**, with the kind of business asked
 * first because it decides what the rest of the application needs.
 *
 * Both steps are one form, the pattern Add machine set: moving between them only shows and hides
 * fields, so nothing typed is lost and "Save for later" works from either step. The documents
 * and the machines sit inside the steps that ask for them rather than in blocks of their own.
 */
export function SetupForm({
  initial, districts, services, operatingDistricts, businessTypes, pricingBases,
  documents, machines, payout, machineCount,
}: Props) {
  const [state, action, saving] = useActionState(useSafely(saveSetup), {} as FormState);
  const e = state.fieldErrors ?? {};
  const v = state.values ?? {};
  const val = (k: keyof Initial) => (v[k] !== undefined ? v[k] : (initial[k] as string));
  const chosen = new Set(v.services !== undefined ? v.services.split(",").filter(Boolean) : initial.services);
  const working = new Set(v.operatingDistricts !== undefined
    ? v.operatingDistricts.split(",").filter(Boolean)
    : initial.operatingDistricts);
  const districtId = useId();
  const descId = useId();
  const steps = useSteps({ count: STEPS, fieldStep: FIELD_STEP, fieldErrors: e });
  const form = useRef<HTMLFormElement>(null);

  // Only what the machines can actually do can be offered. The server checks this again; here it
  // is so nobody ticks a service and finds out at the end why it was refused.
  const [picked, setPicked] = useState(chosen);
  const offerable = services.filter((s) => s.ready);
  const unavailable = services.filter((s) => !s.ready);

  /**
   * What step one still needs, in the order somebody reads the page. Read off the form rather
   * than from the saved values, because what matters is what is on screen right now.
   */
  const checkFirstStep = () => {
    const fields = form.current?.elements as (HTMLFormControlsCollection & Record<string, HTMLInputElement | undefined>) | undefined;
    if (!fields?.businessType?.value) return "Choose what kind of business this is.";
    if ((fields.name?.value ?? "").trim().length < 2) return "Enter your business name.";
    return "";
  };

  return (
    <form action={action} className="form-soft" ref={form}>
      <CheckFirst title="Check your business details" action="Submit for review" />
      {/* ------------------------------------------------ step one: who you are */}
      <div className="form-step" hidden={!steps.shown(0)}>
        <h2 className="setup__step-title">About your business</h2>

        {/* First, because it decides what the rest of the application has to show. */}
        <Choice name="businessType" label="What kind of business is this?" options={businessTypes}
          value={val("businessType")} error={e.businessType}
          hint="Whether you trade as yourself or as a business that is registered somewhere. It tells farmers who they are dealing with, and it is on the agreement they accept." />

        <Field name="name" label="Business name" placeholder="Enter your business name" autoComplete="organization" defaultValue={val("name")} error={e.name} />
        <Field name="phone" label="Business phone number" type="tel" inputMode="tel" prefix="+232" placeholder="00 000 000" autoComplete="tel-national" defaultValue={val("phone").replace(/^\+232/, "")} error={e.phone} />
        <Field name="email" label="Business email" type="email" inputMode="email" placeholder="abc@gmail.com" autoComplete="email" defaultValue={val("email")} error={e.email} />

        <Field name="authorisedName" label="Person who can offer and allocate your equipment" placeholder="Full name" defaultValue={val("authorisedName")} error={e.authorisedName}
          hint="The one person who may commit a machine to a job. Sagora contacts them about quotes and bookings, and their name is on the agreement a farmer accepts." />
        <Field name="authorisedRole" label="Their role" placeholder="For example, owner or manager" defaultValue={val("authorisedRole")} error={e.authorisedRole} />

        <div className={`field${e.district ? " field--invalid" : ""}`}>
          <label className="field__label" htmlFor={districtId}>District your office is in</label>
          <div className="field__box">
            <select key={val("district")} id={districtId} name="district" className="field__input" defaultValue={val("district")} aria-invalid={e.district ? true : undefined}>
              <option value="">Select a district</option>
              {districts.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          {e.district ? <p className="field__error">{e.district}</p> : null}
        </div>

        <Field icon="pin" name="town" label="Town or village" placeholder="Where your office is" defaultValue={val("town")} error={e.town} />
        <Field icon="pin" name="officeAddress" label="Office or business address"
          placeholder="Street, plot or nearest landmark" maxLength={200}
          defaultValue={val("officeAddress")} error={e.officeAddress} />

        {documents}
        {e.documents ? <p className="notice notice--error" role="alert">{e.documents}</p> : null}
      </div>

      {/* ------------------------------------------------ step two: what you do */}
      <div className="form-step" hidden={!steps.shown(1)}>
        <h2 className="setup__step-title">What you do</h2>

        {machines}
        {e.machines ? <p className="notice notice--error" role="alert">{e.machines}</p> : null}

        {/* Where the work happens, which is a different question from where the office is. Only
            this list brings requests: an office in a district is not an offer to work there. */}
        <fieldset className={`field setup__services${e.operatingDistricts ? " field--invalid" : ""}`}>
          <legend className="field__label">Districts you work in</legend>
          <p className="field__helper">
            Tick every district you will travel to. Requests reach you from these, not from wherever
            your office happens to be. Sagora checks each one before requests start coming.
          </p>
          <div className="setup__checks">
            {operatingDistricts.map((d) => (
              <label key={d} className="setup__check">
                <input type="checkbox" name="operatingDistricts" value={d} defaultChecked={working.has(d)} />
                <span>{d}</span>
              </label>
            ))}
          </div>
          {e.operatingDistricts ? <p className="field__error">{e.operatingDistricts}</p> : null}
        </fieldset>

        <fieldset className={`field setup__services${e.services ? " field--invalid" : ""}`}>
          <legend className="field__label">Services you offer</legend>
          <p className="field__helper">
            Only the work your machines can do. Add a machine above and more appear here.
          </p>
          <div className="setup__checks">
            {offerable.map((s) => (
              <label key={s.id} className="setup__check">
                <input type="checkbox" name="services" value={s.id} checked={picked.has(s.id)}
                  onChange={(ev) => setPicked((was) => {
                    const next = new Set(was);
                    if (ev.target.checked) next.add(s.id); else next.delete(s.id);
                    return next;
                  })} />
                <span>{s.label}</span>
              </label>
            ))}
          </div>
          {offerable.length === 0 ? (
            <p className="field__helper">
              Nothing can be offered yet. {machineCount === 0 ? "Add a machine above." : "None of your machines is ready for a service on its own — check what each one still needs."}
            </p>
          ) : null}
          {unavailable.length > 0 ? (
            <details className="setup__unavailable">
              <summary>Why some services are not listed ({unavailable.length})</summary>
              <ul>
                {unavailable.map((s) => <li key={s.id}>{s.summary}</li>)}
              </ul>
            </details>
          ) : null}
          {e.services ? <p className="field__error">{e.services}</p> : null}
        </fieldset>

        <Choice name="pricingBasis" label="How do you price work?" options={pricingBases} value={val("pricingBasis")} error={e.pricingBasis} />
        <Field name="includedCosts" label="What your price includes" placeholder="For example, operator and fuel, not transport" maxLength={300} defaultValue={val("includedCosts")} error={e.includedCosts}
          hint="Farmers compare quotes on this. Say whether fuel, the operator and getting the machine to the farm are in your price or charged on top." />
        <Field name="depositTerms" label="Deposit you ask for" placeholder="For example, half before we travel, or No deposit" maxLength={300} defaultValue={val("depositTerms")} error={e.depositTerms} />
        <Field name="cancellationTerms" label="If the work is cancelled" placeholder="For example, full refund up to 2 days before" maxLength={300} defaultValue={val("cancellationTerms")} error={e.cancellationTerms}
          hint="Sagora follows these terms when a job is cancelled after the work has started, or when you cancel. Before the work starts, a farmer who cancels gets back what they paid, less Sagora's service fee." />

        <div className={`field${e.description ? " field--invalid" : ""}`}>
          <label className="field__label" htmlFor={descId}>About your business <span className="setup__optional">(optional)</span></label>
          <div className="field__box setup__textarea">
            <textarea id={descId} name="description" className="field__input" rows={4} maxLength={500} defaultValue={val("description")} placeholder="Tell farmers what you do and the area you cover" />
          </div>
          {e.description ? <p className="field__error">{e.description}</p> : null}
        </div>

        {payout}
        {e.payout ? <p className="notice notice--error" role="alert">{e.payout}</p> : null}
      </div>

      {steps.stepError ? <p className="notice notice--error" role="alert">{steps.stepError}</p> : null}
      {state.error ? <p className="notice notice--error" role="alert">{state.error}</p> : null}
      <FormNotice state={state} />

      <StepBars step={steps.step} count={STEPS} />

      {/* The window's footer: Back beside the button that moves you on, each taking half the row.
          Three buttons abreast is what broke the alignment — "Submit for review" had no room to
          sit on one line — so saving for later, which is neither of those things, sits under them.

          The keys matter. Without them React keeps the same DOM node and only swaps `type` from
          button to submit, and the browser decides whether a click submits *after* the click has
          finished going round — by which time the node it clicked is a submit button. Continue
          then sent the form. A key per button means React builds a new one instead. */}
      <div className="form-actions">
        {!steps.first ? <button key="back" type="button" className="button button--soft" onClick={steps.back}>Back</button> : null}
        {steps.last ? (
          <button key="submit" type="submit" name="intent" value="submit" className="button" disabled={saving} aria-busy={saving} formNoValidate>
            {saving ? "Please wait…" : "Submit for review"}
          </button>
        ) : (
          <button key="continue" type="button" className="button" onClick={() => steps.next(checkFirstStep)}>Continue</button>
        )}
      </div>
      {/* Available from either step: somebody halfway through step two should not have to go
          back to step one to keep what they have written. */}
      <button type="submit" name="intent" value="draft" className="button button--ghost setup__later" disabled={saving} formNoValidate data-check-skip>
        Save for later
      </button>
    </form>
  );
}
