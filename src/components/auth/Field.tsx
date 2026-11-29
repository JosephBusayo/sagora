"use client";

import { useEffect, useId, useRef, useState } from "react";
import { focusFirstError } from "./focus-first-error";
import { Icon, type IconName } from "@/components/app/Icon";
import { Hint } from "@/components/app/Hint";

type Props = {
  name: string;
  label: string;
  type?: "text" | "email" | "tel";
  placeholder?: string;
  autoComplete?: string;
  inputMode?: "text" | "email" | "tel" | "numeric";
  defaultValue?: string;
  required?: boolean;
  error?: string;
  helper?: string;
  /** Fixed text shown inside the box before the input, e.g. the +232 country code. */
  prefix?: string;
  /** A small grey icon at the start of the box, as the design marks a place with a pin. */
  icon?: IconName;
  maxLength?: number;
  /** Told what was typed, for a field another field is worked out from. */
  onChange?: (value: string) => void;
  /**
   * A sentence behind an info icon on the label, for a field whose name is not self-explanatory.
   * Helper text is better when the explanation always matters; this is for the ones somebody
   * only needs once. See components/app/Hint.tsx.
   */
  hint?: React.ReactNode;
};

export function Field({
  name,
  label,
  type = "text",
  placeholder,
  autoComplete,
  inputMode,
  defaultValue,
  required = true,
  error,
  helper,
  prefix,
  icon,
  maxLength,
  onChange,
  hint,
}: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  // Checked when someone leaves the field, so nobody is told off while still typing.
  const [local, setLocal] = useState("");
  const shown = error || local;
  const describedBy = shown ? `${id}-err` : helper ? `${id}-help` : undefined;
  useEffect(() => {
    if (error) focusFirstError(input.current?.form);
  }, [error]);

  function check(el: HTMLInputElement) {
    if (el.validity.valueMissing) setLocal(`Enter ${label.toLowerCase()}`);
    else if (el.validity.typeMismatch && type === "email") setLocal("Enter a valid email address");
    else setLocal("");
  }

  return (
    <div className={`field${shown ? " field--invalid" : ""}`}>
      <label className="field__label" htmlFor={id}>
        {label}
        {!required && !/optional/i.test(label) ? " (optional)" : null}
        {hint ? <Hint htmlFor={id} label={`What ${label.toLowerCase()} means`}>{hint}</Hint> : null}
      </label>
      <div className="field__box">
        {icon ? <span className="field__icon" aria-hidden="true"><Icon name={icon} size={18} /></span> : null}
        {prefix ? <span className="field__prefix">{prefix}</span> : null}
        <input
          ref={input}
          id={id}
          className="field__input"
          name={name}
          type={type}
          placeholder={placeholder}
          autoComplete={autoComplete}
          inputMode={inputMode}
          defaultValue={defaultValue}
          required={required}
          maxLength={maxLength}
          aria-invalid={shown ? true : undefined}
          aria-describedby={describedBy}
          onBlur={(e) => check(e.currentTarget)}
          onInput={(e) => { setLocal(""); onChange?.(e.currentTarget.value); }}
        />
      </div>
      {shown ? (
        <p className="field__error" id={`${id}-err`}>
          {shown}
        </p>
      ) : helper ? (
        <p className="field__helper" id={`${id}-help`}>
          {helper}
        </p>
      ) : null}
    </div>
  );
}
