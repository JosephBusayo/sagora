"use client";

/**
 * Keeps a half-filled form in the browser, so leaving the page does not throw the answers away.
 * Somebody who reloads, closes the tab, or walks off and comes back later finds what they had
 * already typed still there.
 *
 * Written for the booking form and moved here, unchanged, when Karim's handover asked for the same
 * of the equipment form: "drafts and uploads must survive a dropped connection, and a retry must
 * not create a duplicate" (A16). It knows nothing about either form — only about named controls —
 * which is why it lifted cleanly rather than being written twice.
 *
 * localStorage, not sessionStorage: sessionStorage dies with the tab, and "I closed it and came
 * back" is exactly the case this is for. It never leaves the device and is never sent anywhere.
 */

/** How long a draft is kept. It holds a name and a phone number, so it does not sit there for
 * ever on a shared phone - and a week-old half-filled form is not worth restoring anyway. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** The form drives these itself; restoring them would fight it. */
const SKIP = new Set(["step", "requestId", "submissionKey", "directTo"]);

/** A tick-box group keeps every box ticked, so it is saved as a list; everything else is one value. */
type Value = string | string[];
type Draft = { at: number; values: Record<string, Value> };

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** The named controls worth saving, in form order. */
function controls(form: HTMLFormElement): Control[] {
  return Array.from(form.elements).filter(
    (el): el is Control =>
      (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) &&
      Boolean(el.name) && !SKIP.has(el.name),
  );
}

export function readDraft(key: string): Record<string, Value> | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const draft = JSON.parse(raw) as Draft | null;
    if (!draft?.values || typeof draft.at !== "number" || Date.now() - draft.at > MAX_AGE_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return draft.values;
  } catch {
    return null; // Private browsing, cleared storage, or something else wrote nonsense here.
  }
}

/**
 * Saves what is on screen now, merged over what was saved before. Only the fields actually shown
 * on this step are read: the hidden ones carrying the other step's answers are posted blank on
 * step one, and reading those would wipe answers the farmer has already given.
 */
export function saveDraft(key: string, form: HTMLFormElement): void {
  try {
    const values = { ...(readDraft(key) ?? {}) };
    const boxes = new Set<string>();
    for (const field of controls(form)) {
      if (field instanceof HTMLInputElement && field.type === "checkbox") {
        // Every ticked box, not the last one. Saving one value per name is what dropped ploughing
        // when ploughing and planting were both ticked (Karim, Dec 2026). A group on screen with
        // nothing ticked is saved empty, so unticking survives a reload too.
        if (!boxes.has(field.name)) { boxes.add(field.name); values[field.name] = []; }
        if (field.checked) (values[field.name] as string[]).push(field.value);
        continue;
      }
      if (field instanceof HTMLInputElement && field.type === "radio") {
        if (field.checked) values[field.name] = field.value;
        continue;
      }
      if (field instanceof HTMLInputElement && field.type === "hidden") continue;
      // A choice still on what the page gave it is not an answer; one the person changed is.
      // Kept apart so restoring never overrides a choice the server or a voice note made.
      if (field instanceof HTMLSelectElement && field.value === defaultOf(field)) {
        delete values[field.name];
        continue;
      }
      values[field.name] = field.value;
    }
    localStorage.setItem(key, JSON.stringify({ at: Date.now(), values } satisfies Draft));
  } catch {
    // Storage full or refused. The form still works; only the saving is lost.
  }
}

/**
 * Writes a value the way a person typing it would, so React sees the change rather than only
 * the DOM. React keeps its own record of what each field last held and ignores a plain
 * assignment; going through the prototype's setter updates that record too.
 *
 * It matters because some of this form appears only once React knows an answer: Crop shows when
 * a service is chosen, the chiefdoms follow the district. Setting the value silently would put
 * the answers back but leave those fields unbuilt.
 */
function setValue(field: Control, value: string): void {
  const proto = Object.getPrototypeOf(field) as object;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * Puts a saved draft back into the form after it is drawn. Done to the rendered fields rather
 * than to what the server renders, because the server cannot see the browser's storage - markup
 * built from it would not match on hydration.
 *
 * A field the server or a voice note has already filled is left alone: those are newer. Safe to
 * run again whenever more of the form appears, since it only ever fills a field that is empty.
 */
export function restoreDraft(key: string, form: HTMLFormElement): void {
  const values = readDraft(key);
  if (!values) return;
  const fields = controls(form);
  // A tick-box group that already has a tick was filled by the server or a voice note, which is
  // newer than the draft, so it is left as it is — the same rule as a text field with a value.
  const filled = new Set(fields.filter((f) => f instanceof HTMLInputElement && f.type === "checkbox" && f.checked).map((f) => f.name));
  for (const field of fields) {
    const saved = values[field.name];
    if (saved === undefined) continue;
    if (field instanceof HTMLInputElement && field.type === "checkbox" && filled.has(field.name)) continue;
    if (field instanceof HTMLInputElement && (field.type === "radio" || field.type === "checkbox")) {
      // Drafts saved before tick-boxes were kept as lists hold a single value.
      const want = Array.isArray(saved) ? saved.includes(field.value) : field.value === saved;
      // Clicked rather than set: React hears a tick-box through its click, not a change event,
      // so a box ticked by assignment looked ticked while the form still thought it empty — Crop
      // never appeared for a restored service.
      if (want && !field.checked) field.click();
      continue;
    }
    if (Array.isArray(saved)) continue;
    // A choice that already has a value — "acres" is the unit before anybody picks one — is put
    // back while it is still on that starting value. Skipping it for being non-empty is what
    // turned 2.5 hectares into 2.5 acres after a refresh (Karim, Dec 2026).
    if (field instanceof HTMLSelectElement) {
      if (field.value !== saved && field.value === defaultOf(field) && [...field.options].some((o) => o.value === saved)) {
        setValue(field, saved);
      }
      continue;
    }
    if (field.value) continue;
    // Hidden fields carry the other step's answers, and are blank until the server has them -
    // which after a reload it no longer does. They are what survives step two across a refresh.
    // Nothing watches them, so they are set plainly.
    if (field instanceof HTMLInputElement && field.type === "hidden") field.value = saved;
    else setValue(field, saved);
  }
}

/** The option a select started on: the one the page marked, or the first. */
function defaultOf(field: HTMLSelectElement): string {
  return ([...field.options].find((o) => o.defaultSelected) ?? field.options[0])?.value ?? "";
}

export function clearDraft(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing to do: an unreadable store is an empty one as far as this is concerned.
  }
}
