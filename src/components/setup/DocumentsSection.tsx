"use client";

import { startTransition, useActionState, useRef, useState, useTransition } from "react";
import { useSafely } from "@/components/app/safely";
import { FormNotice } from "@/components/app/FormNotice";
import { askToConfirm } from "@/components/app/confirm";
import { removeDocumentAction, uploadDocumentAction } from "@/app/(platform)/provider/setup/actions";
import type { FormState } from "@/app/(platform)/provider/actions";

type Doc = { id: string; kind: string; kindLabel: string; fileName: string };

/**
 * Registration first, because it is the one Sagora has to have. The others follow it.
 *
 * Karim, 28 Nov 2026: the business registration document is compulsory; ID and anything else are
 * optional. The order here says so before the validation has to.
 */
const KINDS = [
  { id: "registration", label: "Business registration" },
  { id: "id", label: "ID of the person in charge" },
  { id: "other", label: "Other supporting document" },
];

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_SIDE = 1600;

const asDataUrl = (file: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

/** A phone photo of a card is several MB: shrink it so it sends on mobile data and stays readable. */
async function prepare(file: File): Promise<string> {
  if (file.type === "application/pdf") return asDataUrl(file);
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

/**
 * Registration papers for the review (UC02). Each file is saved on its own as soon as it is
 * chosen, so a dropped connection loses one upload, never the whole application.
 *
 * It has no `<form>` of its own any more. It now sits inside the setup form's first step, and a
 * form inside a form is not valid HTML — so the upload calls its action directly with a FormData
 * it builds, and the remove button calls its action in a transition. Behaviour is unchanged;
 * what changed is that documents are now part of the step that asks for them, instead of a
 * separate block above the whole thing.
 */
export function DocumentsSection({ docs }: { docs: Doc[] }) {
  const [state, action, uploading] = useActionState(useSafely(uploadDocumentAction), {} as FormState);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, startRemoving] = useTransition();
  const kindField = useRef<HTMLSelectElement>(null);

  async function choose(file: File | undefined) {
    setProblem("");
    if (!file) return;
    if (!["image/jpeg", "image/png", "application/pdf"].includes(file.type) && !file.type.startsWith("image/")) {
      setProblem("Use a photo or a PDF.");
      return;
    }
    if (file.type === "application/pdf" && file.size > MAX_BYTES) {
      setProblem("That PDF is larger than 3 MB. Take a photo of the page instead.");
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("kind", kindField.current?.value ?? "registration");
      fd.set("file", await prepare(file));
      fd.set("fileName", file.name);
      // Inside a transition, which is how React wants an action-state dispatch called outside a
      // form. Without it the upload still works but `uploading` never flips, so the button never
      // says "Uploading…" — on mobile data that is the whole of the feedback.
      startTransition(() => action(fd));
    } catch {
      setProblem("That file could not be read. Try another one.");
    } finally {
      setBusy(false);
    }
  }

  function remove(id: string) {
    void askToConfirm("Remove this document?", "Remove").then((yes) => {
      if (!yes) return;
      const fd = new FormData();
      fd.set("id", id);
      startRemoving(() => removeDocumentAction(fd));
    });
  }

  const has = (kind: string) => docs.some((d) => d.kind === kind);

  return (
    <section className="setup__docs" aria-labelledby="docs-title">
      <h2 id="docs-title">Documents</h2>
      <p className="field__helper">
        Sagora needs your business registration document before it can review your application.
        An ID for the person in charge, and anything else that supports it, help but are not
        required. Only Sagora&rsquo;s reviewers can see these.
      </p>
      <p className={`field__helper${has("registration") ? " field__helper--ok" : ""}`}>
        {has("registration") ? "Business registration added." : "Business registration still needed."}
      </p>
      {docs.length ? (
        <ul className="doc-list">
          {docs.map((d) => (
            <li key={d.id}>
              <a href={`/provider/setup/document/${d.id}`} target="_blank" rel="noopener">{d.kindLabel}: {d.fileName}</a>
              <button type="button" className="resend__button" disabled={removing} onClick={() => remove(d.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="form-soft doc-upload">
        <div className="field">
          <label className="field__label" htmlFor="doc-kind">What are you adding?</label>
          <div className="field__box">
            <select id="doc-kind" name="docKind" ref={kindField} className="field__input" defaultValue="registration">
              {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
          </div>
        </div>
        <label className="button button--ghost doc-upload__pick">
          {busy || uploading ? "Uploading…" : "Choose a photo or PDF"}
          <input type="file" accept="image/*,application/pdf" className="photo-pick__input" disabled={busy || uploading}
            onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {problem ? <p className="notice notice--error" role="alert">{problem}</p> : null}
        {state.error ? <p className="notice notice--error" role="alert">{state.error}</p> : null}
        <FormNotice state={state} />
      </div>
    </section>
  );
}
