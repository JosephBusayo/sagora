"use client";

import { CheckFirst } from "@/components/app/CheckFirst";
import { useSafely } from "@/components/app/safely";
import { useModal } from "@/components/app/useModal";
import { FormNotice } from "@/components/app/FormNotice";
import { useActionState, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { Field } from "@/components/auth/Field";
import type { FormState } from "@/app/(platform)/provider/actions";
import { editMember, inviteMember } from "@/app/(platform)/provider/(app)/team/actions";
import type { Row } from "./TeamTable";
import { ModalClose } from "@/components/app/ModalClose";

type Option = { id: string; label: string };
type Props = {
  mode: "invite" | "edit";
  member?: Row;
  roles: Option[];
  permissions: Option[];
  onClose: () => void;
};

function Select({ name, label, options, placeholder, defaultValue, error }: {
  name: string; label: string; options: Option[]; placeholder: string; defaultValue?: string; error?: string;
}) {
  return (
    <div className={`field${error ? " field--invalid" : ""}`}>
      <label className="field__label" htmlFor={`sel-${name}`}>{label}</label>
      <div className="field__box">
        <select key={defaultValue ?? ""} id={`sel-${name}`} name={name} className="field__input" defaultValue={defaultValue ?? ""}>
          <option value="">{placeholder}</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </div>
      {error ? <p className="field__error">{error}</p> : null}
    </div>
  );
}

function Buttons({ label, onClose }: { label: string; onClose: () => void }) {
  const { pending } = useFormStatus();
  return (
    <div className="form-actions">
      <button type="button" className="button button--soft" onClick={onClose} disabled={pending}>Cancel</button>
      <button type="submit" formNoValidate className="button" disabled={pending} aria-busy={pending}>{pending ? "Please wait…" : label}</button>
    </div>
  );
}

export function MemberModal({ mode, member, roles, permissions, onClose }: Props) {
  const action = mode === "invite" ? inviteMember : editMember;
  const [state, formAction] = useActionState(useSafely(action), {} as FormState);
  const ref = useRef<HTMLDivElement>(null);
  const close = useModal(ref, onClose);
  const done = Boolean(state.notice);

  // Close once the server confirms, and allow Escape at any time.
  useEffect(() => {
    if (done) {
      const t = setTimeout(onClose, 900);
      return () => clearTimeout(t);
    }
  }, [done, onClose]);


  const e = state.fieldErrors ?? {};
  const v = state.values ?? {};
  const val = (k: string, fallback = "") => v[k] ?? fallback;

  return (
    <div className="modal-backdrop" onMouseDown={(ev) => { if (ev.target === ev.currentTarget) close(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" ref={ref}>
        <ModalClose onClose={close} />
        <div className="modal__head">
          <h2 id="modal-title">{mode === "invite" ? "Invite team member" : "Edit team member"}</h2>
          <p>{mode === "invite" ? "Add someone to your business and set their permissions" : "Update team member details and permissions"}</p>
        </div>
        <form action={formAction} className="form-soft">
          <CheckFirst />
          {member ? <input type="hidden" name="id" value={member.id} /> : null}
          <Field name="name" label="Full name" placeholder="Salieu Jalloh" autoComplete="name" defaultValue={val("name", member?.name ?? "")} error={e.name} />
          <Field name="phone" label="Phone number" type="tel" inputMode="tel" prefix="+232" placeholder="00 000 000" autoComplete="tel-national"
            defaultValue={val("phone", (member?.phone ?? "").replace(/^\+232/, ""))} error={e.phone} />
          <Field name="email" label="Email address" type="email" inputMode="email" placeholder="abc@gmail.com" autoComplete="email"
            defaultValue={val("email", member?.email ?? "")} error={e.email} />
          <div className="form-row">
            <Select name="role" label="Role" options={roles} placeholder="Select role" defaultValue={val("role", member?.role ?? "")} error={e.role} />
            <Select name="permission" label="Permissions" options={permissions} placeholder="Select permissions" defaultValue={val("permission", member?.permission ?? "")} error={e.permission} />
          </div>
          {mode === "edit" ? (
            <>
              <Field name="skills" label="Equipment they can run (optional)" required={false} placeholder="Tractor, combine harvester" maxLength={200}
                defaultValue={val("skills", member?.skills ?? "")} error={e.skills} />
              <div className="form-row">
                <div className={`field${e.awayTo ? " field--invalid" : ""}`}>
                  <label className="field__label" htmlFor="m-away-from">Away from (optional)</label>
                  <div className="field__box"><input id="m-away-from" name="awayFrom" type="date" className="field__input" defaultValue={val("awayFrom", member?.awayFrom ?? "")} /></div>
                </div>
                <div className={`field${e.awayTo ? " field--invalid" : ""}`}>
                  <label className="field__label" htmlFor="m-away-to">Away until</label>
                  <div className="field__box"><input id="m-away-to" name="awayTo" type="date" className="field__input" defaultValue={val("awayTo", member?.awayTo ?? "")} /></div>
                  {e.awayTo ? <p className="field__error">{e.awayTo}</p> : null}
                </div>
              </div>
            </>
          ) : null}
          {state.error ? <p className="notice notice--error" role="alert">{state.error}</p> : null}
          <FormNotice state={state} />
          <Buttons label={mode === "invite" ? "Send invitation" : "Save changes"} onClose={onClose} />
        </form>
      </div>
    </div>
  );
}
