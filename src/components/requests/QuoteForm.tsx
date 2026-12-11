"use client";

import { CheckFirst } from "@/components/app/CheckFirst";
import { today } from "@/components/app/today";
import { useSafely } from "@/components/app/safely";
import { FormNotice } from "@/components/app/FormNotice";
import { useActionState, useEffect, useState } from "react";
import { StepBars, useSteps } from "@/components/app/Steps";
import { useFormStatus } from "react-dom";
import { Field } from "@/components/auth/Field";
import { sendQuoteAction } from "@/app/(platform)/provider/(app)/requests/quote-actions";
import type { FormState } from "@/lib/auth-flows";
import { ZONE } from "@/lib/zone";
import { FEE_POLICY, serviceFeeOn } from "@/lib/fee";
import { categoryOf, mountsOn } from "@/lib/catalogue";

export type MyQuote = {
  version: number;
  status: string;
  amount: string;        // already formatted for display
  amountInput: string;   // plain number for the form
  includes: string;
  startDate: string;
  validUntil: string;
  note: string;
  statusLabel: string;
  expired: boolean;
  /** Days the work was quoted to take, and the last day it would run. */
  days: number;
  endDate: string;
  /** The machines this quote names, as ids for the form and as text for reading back. */
  assetIds: string[];
  assetNames: string;
  /** The rate behind the total: days times rate is amount. */
  dailyRate: string;
  dailyRateInput: string;
  /** The operator held with the machines. */
  operatorId: string;
  operatorName: string;
  /** When this quote stops being acceptable, as an instant and as words. */
  expiresAt: string;
  expiresAtLabel: string;
  /** Set when what this quote reserved is no longer held for those dates. */
  clash: string | null;
};

/** One stage of the request, for a package. A single-service request has one of these. */
export type QuotableStage = {
  id: string; service: string; serviceLabel: string; sequence: number;
  /** What this quote already said about this stage, when replacing one. */
  startDate?: string; days?: number; amountInput?: string; dailyRateInput?: string;
};

/** One of the provider's machines, as the quote form offers it. */
export type QuotableAsset = { id: string; name: string; detail: string; kind: string };
/** Somebody on the team who can actually be committed to the dates. */
export type QuotableOperator = { id: string; name: string; detail: string };

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" formNoValidate className="button" disabled={pending} aria-busy={pending}>
      {pending ? "Sending…" : label}
    </button>
  );
}

function DateField({ name, label, defaultValue, error, helper }: {
  name: string; label: string; defaultValue?: string; error?: string; helper?: string;
}) {
  return (
    <div className={`field${error ? " field--invalid" : ""}`}>
      <label className="field__label" htmlFor={`q-${name}`}>{label}</label>
      <div className="field__box">
        <input id={`q-${name}`} name={name} type="date" min={today()} suppressHydrationWarning className="field__input" defaultValue={defaultValue} />
      </div>
      {error ? <p className="field__error">{error}</p> : helper ? <p className="field__helper">{helper}</p> : null}
    </div>
  );
}


/** "1,250.50" or "1250.5" as a number of cents, the same way the server reads it. */
const minorOf = (raw: string): number | null => {
  const cleaned = raw.replace(/[\s,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
};

const money = (minor: number) =>
  `Le ${(minor / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The total, worked out rather than typed.
 *
 * Read-only on purpose: days times rate is the whole of it, and letting a provider overtype the
 * answer is how a quote comes to disagree with itself. The server recomputes it from the same two
 * fields, so nothing here is trusted — this is the provider seeing what they are about to send.
 */
function Total({ label, rate, days, error }: { label: string; rate: string; days: string; error?: string }) {
  const r = minorOf(rate);
  const d = Number(days);
  const total = r !== null && Number.isInteger(d) && d >= 1 ? r * d : null;
  return (
    <div className={`field field--computed${error ? " field--invalid" : ""}`}>
      <span className="field__label">{label}</span>
      <div className="field__box field__box--readonly">
        <output className="field__input" aria-live="polite">
          {total === null ? "Enter a daily rate and the days" : money(total)}
        </output>
      </div>
      {error ? <p className="field__error">{error}</p> : (
        <p className="field__helper">
          Worked out from the daily rate and the number of days.
          {/* The provider's price is not the farmer's total: Sagora's fee is added on top (R-03). */}
          {total !== null && FEE_POLICY.approved ? ` The farmer pays ${money(total + serviceFeeOn(total))}, with Sagora's ${FEE_POLICY.percent}% fee added.` : ""}
        </p>
      )}
    </div>
  );
}

/**
 * What an older quote's free-text "covers" line was trying to say.
 *
 * Only ever used to pre-tick the boxes when a provider replaces a quote written before they
 * existed. It guesses, and a wrong guess is visible and one click from being right.
 */
function wordsToCovers(words: string): string {
  const text = words.toLowerCase();
  return [text.includes("fuel") || text.includes("diesel") ? "fuel" : "",
    text.includes("transport") || text.includes("haulage") ? "transport" : ""].filter(Boolean).join(",");
}

/**
 * Which step each field is on, so a refusal from the server opens the step it happened on.
 * A stage field is named `stage-<id>-rate`, so those are matched by prefix below.
 */
const FIELD_STEP: Record<string, number> = {
  covers: 0, dailyRate: 0, days: 0, startDate: 0, amount: 0,
  assetIds: 1, operatorId: 1,
  note: 2, outsideCommitments: 2, confirmCapacity: 2,
};

const STEPS = 3;

export function QuoteForm({ requestId, service, stages, existing, assets, operators, responseHours, onDone }: {
  requestId: string; service: string; existing: MyQuote | null;
  /**
   * Every stage the farmer asked for, in the order the work has to happen.
   *
   * One stage and the form is exactly what it was: one price, one start, one number of days. More
   * than one and each gets its own window and its own price — "plan each operation and reserve its
   * resources for its own window" (Karim's handover, 23 November 2026).
   */
  stages: readonly QuotableStage[];
  assets: readonly QuotableAsset[];
  operators: readonly QuotableOperator[];
  /** How long the farmer has to answer, so the form says the same number the rules enforce. */
  responseHours: number;
  onDone: () => void;
}) {
  const [state, action] = useActionState(useSafely(sendQuoteAction), {} as FormState);
  // The toast says it worked, and the list behind is what changed.
  useEffect(() => {
    if (state.notice) onDone();
  }, [state.notice, onDone]);
  const e = state.fieldErrors ?? {};
  const v = state.values ?? {};
  const locked = existing && (existing.status === "accepted" || existing.status === "not_selected");
  // A rejected post hands back the ids it had; otherwise start from the quote being replaced.
  const chosen = new Set(v.assetIds !== undefined ? v.assetIds.split(",").filter(Boolean) : existing?.assetIds ?? []);
  // Machines first, then the equipment that goes on them (design note, 8 Dec 2026): equipment
  // is offered only once a machine that can pull or carry it has been chosen.
  const machineAssets = assets.filter((a) => categoryOf(a.kind) === "machine");
  const equipmentAssets = assets.filter((a) => categoryOf(a.kind) === "equipment");
  const [machinesOn, setMachinesOn] = useState<string[]>(() => machineAssets.filter((a) => chosen.has(a.id)).map((a) => a.id));
  const chosenKinds = machineAssets.filter((a) => machinesOn.includes(a.id)).map((a) => a.kind);
  const fitting = equipmentAssets.filter((a) => chosenKinds.some((k) => mountsOn(a.kind, k)));
  const pack = stages.length > 1;

  // What the price covers, as two ticks. A quote sent before this change carries a sentence in
  // `includes`; its words are read for the two ticks so replacing it does not silently drop
  // what the provider had already told the farmer.
  const coversFrom = (v.covers ?? (existing ? wordsToCovers(existing.includes) : "")).split(",");
  const coversFuel = coversFrom.includes("fuel");
  const coversTransport = coversFrom.includes("transport");

  // The two numbers the total is made of, tracked so it can be shown while it is being typed.
  const [rate, setRate] = useState(v.dailyRate ?? existing?.dailyRateInput ?? "");
  const [days, setDays] = useState(v.days ?? (existing ? String(existing.days) : ""));
  const [stageFigures, setStageFigures] = useState<Record<string, string>>({});
  const setStage = (id: string, what: "rate" | "days", value: string) =>
    setStageFigures((f) => ({ ...f, [`${id}-${what}`]: value }));
  const stageField = (id: string, what: "rate" | "days", fallback: string | undefined): string =>
    stageFigures[`${id}-${what}`] ?? v[`stage-${id}-${what}`] ?? fallback ?? "";

  // Every stage field belongs to the pricing step, whatever the stage is called.
  const fieldStep = { ...FIELD_STEP, ...Object.fromEntries(Object.keys(e).filter((k) => k.startsWith("stage-")).map((k) => [k, 0])) };
  const steps = useSteps({ count: STEPS, fieldStep, fieldErrors: e });

  /**
   * What each step needs before it will let go. Deliberately only the figures the provider
   * cannot send a quote without — the server checks all of it again, and being nagged about an
   * optional note on the way past is worse than being refused once at the end.
   */
  const checkStep = () => {
    if (steps.step === 0) {
      // QA-04: the same lines the server draws, drawn here, so a rate of -1 or a start date in the
      // past is caught on this step rather than after the provider has reached the final review.
      const form = document.querySelector<HTMLFormElement>("form.quote-form") ?? undefined;
      const read = (name: string) => (form?.elements.namedItem(name) as HTMLInputElement | null)?.value.trim() ?? "";
      const positive = (x: string) => /^\d[\d,]*(\.\d{1,2})?$/.test(x) && Number(x.replace(/,/g, "")) > 0;
      const past = (d: string) => Boolean(d) && d < today();
      if (pack) {
        for (const stage of stages) {
          const r = read(`stage-${stage.id}-rate`);
          if (r && !positive(r)) return `Enter a rate above zero for ${stage.serviceLabel.toLowerCase()}.`;
          if (past(read(`stage-${stage.id}-start`))) return "Choose a start date from today on.";
        }
        return "";
      }
      if (!rate.trim()) return "Enter your rate for one working day.";
      if (!positive(rate.trim())) return "Enter a rate above zero.";
      if (!days.trim() || Number(days) < 1) return "Enter how many days the work will take.";
      if (past(read("startDate"))) return "Choose a start date from today on.";
      return "";
    }
    if (steps.step === 1 && assets.length > 0 && chosen.size === 0 && !document.querySelector<HTMLInputElement>('input[name="assetIds"]:checked')) {
      return "Choose the machines you will put on this work.";
    }
    return "";
  };

  if (locked) {
    return (
      <div className="quote-summary">
        <p className={`pill pill--${existing.status === "accepted" ? "quotes_sent" : "cancelled"}`}>{existing.statusLabel}</p>
        <dl className="setup__summary">
          {/* Daily rate, then the total it comes to (Joseph, 25 Nov 2026). */}
          {existing.dailyRate ? <><dt>Daily rate</dt><dd>{existing.dailyRate}</dd></> : null}
          <dt>Your price</dt><dd>{existing.amount}</dd>
          <dt>Covers</dt><dd>{existing.includes}</dd>
          <dt>Can start</dt><dd>{existing.startDate}</dd>
          <dt>Days to finish</dt><dd>{existing.days}</dd>
          {existing.assetNames ? <><dt>Equipment</dt><dd>{existing.assetNames}</dd></> : null}
          <dt>Version</dt><dd>{existing.version}</dd>
        </dl>
        <p className="field__helper">
          {existing.status === "accepted"
            ? "The farmer accepted this exact version. It cannot be changed."
            : "The farmer chose another provider."}
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="form-soft quote-form">
      <CheckFirst title="Check your quote" action={existing ? "Replace quote" : "Send quote"} />
      <input type="hidden" name="requestId" value={requestId} />
      {existing ? (
        <p className="notice notice--success" role="status">
          {existing.expired
            ? `Your quote (version ${existing.version}) expired after ${responseHours} hours without an answer. Sending again replaces it with a new version.`
            : `You quoted ${existing.amount} (version ${existing.version}). Sending again replaces it with a new version; the farmer keeps seeing what you sent until then.`}
        </p>
      ) : null}
      {existing?.clash ? (
        <p className="notice notice--error" role="alert">{existing.clash} Change the dates or the equipment before the farmer tries to accept.</p>
      ) : null}
      {/* --------------------------------------------------- step one: the price */}
      <div className="form-step" hidden={!steps.shown(0)}>
      {/* Joseph, 25 Nov 2026: two boxes instead of a sentence. A farmer comparing two quotes
          could not compare "fuel and operator included" against "we bring diesel"; they can
          compare two ticks. The equipment and the operator are named on the quote already. */}
      <fieldset className="field quote-covers">
        <legend className="field__label">What your price covers</legend>
        <div className="setup__checks">
          <label className="setup__check">
            <input type="checkbox" name="covers" value="fuel" defaultChecked={coversFuel} />
            <span>Fuel</span>
          </label>
          <label className="setup__check">
            <input type="checkbox" name="covers" value="transport" defaultChecked={coversTransport} />
            <span>Transport</span>
          </label>
        </div>
        <p className="field__helper">
          Tick what the farmer does not pay for separately. The farmer sees exactly this.
        </p>
        {e.covers ? <p className="field__error">{e.covers}</p> : null}
      </fieldset>

      {pack ? (
        /* A package: every stage priced and dated on its own. The farmer sees that harrowing is one
           day and ploughing three rather than one opaque total, and the server holds the machines
           for each window separately. */
        <fieldset className="field quote-stages">
          <legend className="field__label">Plan each stage</legend>
          <p className="field__helper">
            The farmer asked for {stages.length} operations on the same land, in this order. Leave real gaps
            between them — your equipment and operator are held for every stage, travel included.
          </p>
          {stages.map((stage) => (
            <div key={stage.id} className="quote-stages__stage">
              <h4 className="quote-stages__name">{stage.sequence}. {stage.serviceLabel}</h4>
              <div className="form-row">
                <DateField name={`stage-${stage.id}-start`} label="Starts on"
                  defaultValue={v[`stage-${stage.id}-start`] ?? stage.startDate}
                  error={e[`stage-${stage.id}-start`]} />
                <div className={`field${e[`stage-${stage.id}-days`] ? " field--invalid" : ""}`}>
                  <label className="field__label" htmlFor={`q-days-${stage.id}`}>Days</label>
                  <div className="field__box">
                    <input id={`q-days-${stage.id}`} name={`stage-${stage.id}-days`} type="number" min={1} max={120}
                      step={1} inputMode="numeric" className="field__input"
                      defaultValue={v[`stage-${stage.id}-days`] ?? (stage.days ? String(stage.days) : "1")}
                      onChange={(ev) => setStage(stage.id, "days", ev.currentTarget.value)} />
                  </div>
                  {e[`stage-${stage.id}-days`] ? <p className="field__error">{e[`stage-${stage.id}-days`]}</p> : null}
                </div>
              </div>
              <div className="form-row">
                <Field name={`stage-${stage.id}-rate`} label="Rate for one day (Le)" type="text" inputMode="numeric"
                  placeholder="750.00" defaultValue={v[`stage-${stage.id}-rate`] ?? stage.dailyRateInput}
                  error={e[`stage-${stage.id}-rate`]}
                  onChange={(value) => setStage(stage.id, "rate", value)} />
                <Total label="Price for this stage" rate={stageField(stage.id, "rate", stage.dailyRateInput)}
                  days={stageField(stage.id, "days", stage.days ? String(stage.days) : "1")}
                  error={e[`stage-${stage.id}-amount`]} />
              </div>
            </div>
          ))}
          <p className="field__helper">
            The farmer is quoted the stages added up, plus Sagora&rsquo;s service fee. You keep every stage price in full.
          </p>
        </fieldset>
      ) : (
        <>
          {/* Days times rate is the total. Karim's handover asks for all three on the record —
              "numeric working days, daily rate and service total" — and the rate comes first,
              because it is the figure a provider actually knows and the total is what it adds up
              to (Joseph, 25 Nov 2026). */}
          <Field name="dailyRate" label="Your rate for one working day (Le)" type="text" inputMode="numeric" placeholder="750.00"
            defaultValue={v.dailyRate ?? existing?.dailyRateInput} error={e.dailyRate}
            onChange={setRate} />
          <div className="form-row">
            <DateField name="startDate" label="Can start on" defaultValue={v.startDate ?? existing?.startDate} error={e.startDate} />
            <div className={`field${e.days ? " field--invalid" : ""}`}>
              <label className="field__label" htmlFor="q-days">Days to finish the work</label>
              <div className="field__box">
                <input id="q-days" name="days" type="number" min={1} max={120} step={1} inputMode="numeric" className="field__input"
                  defaultValue={v.days ?? (existing ? String(existing.days) : "")}
                  onChange={(ev) => setDays(ev.currentTarget.value)} />
              </div>
              {e.days ? <p className="field__error">{e.days}</p> : <p className="field__helper">Counting the start day. The farmer sees this.</p>}
            </div>
          </div>

          {/* Worked out, never typed: total = daily rate × days (Joseph, 25 Nov 2026). Shown so
              the provider can see what they are about to send, and read-only so the figure the
              farmer agrees to is always the one the two numbers above produce. The server works
              it out again from the same two fields and ignores anything posted here. */}
          <Total label="Your price" rate={rate} days={days} error={e.amount} />
        </>
      )}

      </div>

      {/* ------------------------------------- step two: the machines and the operator */}
      <div className="form-step" hidden={!steps.shown(1)}>
      {/* Chosen with the price, not after the farmer has committed: the farmer compares machines
          as well as figures, and the job starts out already carrying them. */}
      <fieldset className={`field quote-assets${e.assetIds ? " field--invalid" : ""}`}>
        <legend className="field__label">Machines you will put on this work</legend>
        {assets.length === 0 ? (
          <p className="field__helper">
            You have no equipment available for work. Add a machine, or clear its faults, before quoting.
          </p>
        ) : (
          <ul className="quote-assets__list">
            {machineAssets.map((a) => (
              <li key={a.id}>
                <label className="readiness__item">
                  <input type="checkbox" name="assetIds" value={a.id} defaultChecked={chosen.has(a.id)}
                    onChange={(ev) => {
                      const on = ev.target.checked;
                      setMachinesOn((cur) => (on ? [...cur, a.id] : cur.filter((x) => x !== a.id)));
                    }} />
                  <span>
                    <strong>{a.name}</strong>
                    {a.detail ? <span className="field__helper">{a.detail}</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {equipmentAssets.length > 0 ? (
          <>
            <p className="field__label">With which equipment</p>
            {fitting.length > 0 ? (
              <ul className="quote-assets__list">
                {fitting.map((a) => (
                  <li key={a.id}>
                    <label className="readiness__item">
                      <input type="checkbox" name="assetIds" value={a.id} defaultChecked={chosen.has(a.id)} />
                      <span>
                        <strong>{a.name}</strong>
                        {a.detail ? <span className="field__helper">{a.detail}</span> : null}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="field__helper">
                {machinesOn.length ? "None of your equipment goes on the machines you chose." : "Choose a machine first, and the equipment that goes on it is listed here."}
              </p>
            )}
          </>
        ) : null}
        {e.assetIds ? <p className="field__error">{e.assetIds}</p> : (
          <p className="field__helper">
            Sending this quote reserves what you pick here, for these dates, until the quote expires. You cannot
            quote the same machine on overlapping dates somewhere else.
          </p>
        )}
      </fieldset>
      <div className={`field${e.operatorId ? " field--invalid" : ""}`}>
        <label className="field__label" htmlFor="q-operator">Operator who will do the work</label>
        <div className="field__box">
          <select id="q-operator" name="operatorId" className="field__input"
            defaultValue={v.operatorId ?? existing?.operatorId ?? ""}>
            <option value="">Choose an operator</option>
            {operators.map((o) => (
              <option key={o.id} value={o.id}>{o.name}{o.detail ? ` — ${o.detail}` : ""}</option>
            ))}
          </select>
        </div>
        {e.operatorId ? <p className="field__error">{e.operatorId}</p> : operators.length === 0 ? (
          <p className="field__helper">
            You have nobody on your team yet. Add an operator under Team before quoting — a quote has to name
            the person who will run the machine.
          </p>
        ) : <p className="field__helper">They are held for these dates as soon as you send.</p>}
      </div>

      </div>

      {/* ------------------------------------------------ step three: before you send */}
      <div className="form-step" hidden={!steps.shown(2)}>
      <div className={`field${e.note ? " field--invalid" : ""}`}>
        <label className="field__label" htmlFor="q-note">Anything the farmer should know</label>
        <div className="field__box" style={{ height: "auto", alignItems: "flex-start" }}>
          <textarea id="q-note" name="note" className="field__input" rows={2} maxLength={500}
            defaultValue={v.note ?? existing?.note} style={{ resize: "vertical" }} />
        </div>
        {e.note ? <p className="field__error">{e.note}</p> : null}
      </div>
      {/* "Require confirmation of machine condition and outside commitments at quotation, and
          recheck before dispatch." Sagora cannot see a tractor break or a neighbour borrow it, so
          the only thing standing behind a reservation is somebody having just looked — and because
          this is a statement at a known moment by a named person, it can go stale, which is what
          blocks a dispatch on a week-old assurance. */}
      <div className={`field${e.outsideCommitments ? " field--invalid" : ""}`}>
        <label className="field__label" htmlFor="q-outside">Work you have on outside Sagora, over these dates</label>
        <div className="field__box" style={{ height: "auto", alignItems: "flex-start" }}>
          <textarea id="q-outside" name="outsideCommitments" className="field__input" rows={2} maxLength={300}
            placeholder="eg: two days on my own farm the week before, nothing else"
            defaultValue={v.outsideCommitments} style={{ resize: "vertical" }} />
        </div>
        {e.outsideCommitments ? <p className="field__error">{e.outsideCommitments}</p> : (
          <p className="field__helper">Leave it empty if there is nothing. Sagora cannot see private work, so it has to ask.</p>
        )}
      </div>
      <fieldset className={`field${e.confirmCapacity ? " field--invalid" : ""}`}>
        <label className="readiness__item">
          <input type="checkbox" name="confirmCapacity" value="yes" defaultChecked={v.confirmCapacity === "yes"} />
          <span>
            <strong>I have checked these machines are in working order and free for these dates.</strong>
            <span className="field__helper">
              Confirmed {new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: ZONE })}.
              You will be asked again before the work goes out.
            </span>
          </span>
        </label>
        {e.confirmCapacity ? <p className="field__error">{e.confirmCapacity}</p> : null}
      </fieldset>

      {/* Said before they send, not discovered afterwards: the window is short and it is theirs
          to plan around. It replaced the "price holds until" date they used to pick themselves. */}
      {/* Said before they send, not discovered afterwards: the window is short, their machine is
          tied up for it, and the deadline can be shorter than {responseHours} hours when the work
          starts sooner than that. */}
      <p className="field__helper">
        Sending holds your equipment and operator for {responseHours} hours, or until the work was due to start,
        whichever comes first. {existing?.expiresAtLabel
          ? `Your current quote expires ${existing.expiresAtLabel}.`
          : "If the farmer does not answer by then, the quote cannot be accepted and everything is free again."}
      </p>
      </div>

      {steps.stepError ? <p className="notice notice--error" role="alert">{steps.stepError}</p> : null}
      {state.error ? <p className="notice notice--error" role="alert">{state.error}</p> : null}
      <FormNotice state={state} />

      <StepBars step={steps.step} count={STEPS} />
      <div className="form-actions">
        <button type="button" className="button button--soft" onClick={steps.first ? onDone : steps.back}>
          {steps.first ? "Close" : "Back"}
        </button>
        {steps.last
          ? <Submit label={existing ? "Replace quote" : "Send a quote"} />
          : <button type="button" className="button" onClick={() => steps.next(checkStep)}>Continue</button>}
      </div>
    </form>
  );
}
