"use client";

import { useEffect, useState } from "react";

/**
 * The multi-step form pattern, taken out of Add machine so every long form behaves the same way.
 *
 * Karim, 28 Nov 2026: forms across the three apps should be standardised, with Add machine as the
 * reference. This is the part of it worth sharing — the rest of a form is its own fields.
 *
 * The rule Add machine established, and the reason it is a hook and not a wrapper component:
 * **every step lives inside one form.** Steps only show and hide fields, so moving between them
 * loses nothing, the browser keeps what was typed, and submitting posts the whole thing at once.
 * Splitting a form into several forms would mean saving partial records, which is how a
 * half-registered business happens.
 *
 * Three things it gives a form:
 *  - `shown(n)` — whether a step's fields are on screen, for `hidden={!shown(n)}`.
 *  - `next()` — moves on, but only after the caller's own check of that step passes.
 *  - a jump to the first step holding a server error, so a refusal never leaves somebody staring
 *    at a step with nothing wrong on it.
 */
export function useSteps({ count, fieldStep, fieldErrors, single = false }: {
  count: number;
  /** Which step each field name sits on, so a server error can open the right one. */
  fieldStep?: Record<string, number>;
  fieldErrors?: Record<string, string>;
  /** True for an edit screen, where everything is on one page and there are no steps at all. */
  single?: boolean;
}) {
  const [step, setStep] = useState(0);
  const [stepError, setStepError] = useState("");

  const bad = fieldErrors ?? {};
  const firstBad = fieldStep
    ? Object.keys(bad).map((k) => fieldStep[k]).filter((n) => n !== undefined).sort((a, b) => a - b)[0]
    : undefined;
  useEffect(() => {
    if (firstBad !== undefined) setStep(firstBad); // eslint-disable-line react-hooks/set-state-in-effect
  }, [firstBad]);

  return {
    step,
    setStep,
    stepError,
    last: step === count - 1,
    first: step === 0,
    /** Whether step `n` is on screen. On an edit screen every step is. */
    shown: (n: number) => single || step === n,
    back: () => setStep((s) => Math.max(0, s - 1)),
    /**
     * Moves on if `check` returns nothing. It returns the message to show instead, so each form
     * decides what its own step requires — the server checks it all again regardless.
     */
    next(check: () => string) {
      const missing = check();
      setStepError(missing);
      if (!missing) setStep((s) => Math.min(count - 1, s + 1));
    },
    clearStepError: () => setStepError(""),
  };
}

/** The progress bars under a multi-step form. Hidden on an edit screen, which has one page. */
export function StepBars({ step, count }: { step: number; count: number }) {
  return (
    <div className="steps" aria-label={`Step ${step + 1} of ${count}`}>
      {Array.from({ length: count }, (_, n) => (
        <span key={n} className={`steps__bar${n <= step ? " steps__bar--on" : ""}`} />
      ))}
    </div>
  );
}
