"use client";

import { startTransition, useActionState, useState, useTransition } from "react";
import { useSafely } from "@/components/app/safely";
import { FormNotice } from "@/components/app/FormNotice";
import { askToConfirm } from "@/components/app/confirm";
import { removeDocumentAction, uploadDocumentAction } from "@/app/(platform)/provider/setup/actions";
import type { FormState } from "@/app/(platform)/provider/actions";

type Doc = { id: string; kind: string; kindLabel: string; fileName: string };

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
 * Registration papers for the review (UC02). Private to the business and Sagora's reviewers.
 *
 * Two slots, not a list behind a chooser (Karim, 29 Nov 2026). The registration document is
 * compulsory, so it is asked for outright rather than being one option in a dropdown somebody
 * can leave on the wrong setting; everything else goes in the slot under it. What a slot sends
 * is decided by the slot, so nothing can be filed as the wrong kind.
 *
 * Each file is saved on its own as soon as it is chosen, so a dropped connection loses one
 * upload, never the whole application. It has no `<form>` of its own: it sits inside the setup
 * form's first step, and a form inside a form is not valid HTML, so the upload calls its action
 * with a FormData it builds and the remove button calls its action in a transition.
 */
export function DocumentsSection({ docs }: { docs: Doc[] }) {
  const [state, action, uploading] = useActionState(useSafely(uploadDocumentAction), {} as FormState);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, startRemoving] = useTransition();
  /** Which slot is sending. Both share one action, so without this both said "Uploading…". */
  const [sending, setSending] = useState("");

  async function choose(kind: string, file: File | undefined) {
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
    setSending(kind);
    try {
      const fd = new FormData();
      fd.set("kind", kind);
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

  // One upload at a time, because both slots call the same action — but only the slot that was
  // clicked says so. The other is simply unavailable until it finishes.
  const working = busy || uploading;
  const registration = docs.filter((d) => d.kind === "registration");
  const supporting = docs.filter((d) => d.kind !== "registration");

  /** One slot: what it is for, what is already in it, and the button that adds to it. */
  const slot = (kind: string, label: string, note: string, held: Doc[], add: string) => (
    <div className="field doc-slot">
      <span className="field__label">{label}</span>
      <p className="field__helper">{note}</p>
      {held.length ? (
        <ul className="doc-list">
          {held.map((d) => (
            <li key={d.id}>
              <a href={`/provider/setup/document/${d.id}`} target="_blank" rel="noopener">{d.fileName}</a>
              <button type="button" className="resend__button" disabled={removing} onClick={() => remove(d.id)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <label className={`button button--ghost doc-upload__pick${working ? " doc-upload__pick--off" : ""}`}>
        {working && sending === kind ? "Uploading…" : held.length ? `Add another ${add}` : "Choose a photo or PDF"}
        <input type="file" accept="image/*,application/pdf" className="photo-pick__input" disabled={working}
          onChange={(e) => { void choose(kind, e.target.files?.[0]); e.target.value = ""; }} />
      </label>
    </div>
  );

  return (
    <section className="setup__docs" aria-labelledby="docs-title">
      <h2 id="docs-title">Documents</h2>
      <p className="field__helper">Only Sagora&rsquo;s reviewers can see these.</p>

      {slot("registration", "Business registration", registration.length
        ? "Added. Sagora will check it."
        : "Required. Sagora cannot review your application without it.", registration, "page")}

      {slot("other", "ID of the person in charge, or another supporting document",
        "Optional, but it helps Sagora review you faster.", supporting, "document")}

      {problem ? <p className="notice notice--error" role="alert">{problem}</p> : null}
      {state.error ? <p className="notice notice--error" role="alert">{state.error}</p> : null}
      <FormNotice state={state} />
    </section>
  );
}
