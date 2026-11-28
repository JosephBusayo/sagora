"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/app/Icon";

/** Longest side, in pixels, after shrinking. Plenty for a card and the details window. */
const MAX_SIDE = 1200;
/** Before shrinking. A camera photo is a few megabytes; anything past this is not a photo. */
const MAX_BYTES = 10 * 1024 * 1024;
/** Two, as asked for. One of the machine, one of the plate or the implement on the back. */
export const MAX_PHOTOS = 2;

const TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

/**
 * Shrinks a phone photo in the browser before it is sent: a 4 MB camera picture becomes a JPEG
 * of about 150 KB, which matters on mobile data and keeps it small enough to store with the
 * record.
 */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.8);
}

type Slot = { url: string; fromServer: boolean };

/**
 * Up to two photos of one machine: dragged in, or chosen from the device.
 *
 * Joseph, 25 Nov 2026: drag and drop, previews, remove or replace before sending, file type and
 * size checked, and the error said out loud. The two photos go into two hidden fields, so the
 * form posts exactly what is on the screen and nothing is uploaded until the machine is saved —
 * a provider who abandons the form has not left a photo behind.
 *
 * Shrinking happens here rather than on the server for the same reason it always did: on a phone
 * over mobile data, sending four megabytes to find out the file was the wrong type is cruel.
 */
export function MachinePhotos({ names, current, label, helper }: {
  /** The hidden field each slot posts into, in order. */
  names: readonly string[];
  /** Photos already saved against this machine, in slot order. */
  current?: readonly (string | null)[];
  label: string;
  helper?: string;
}) {
  const [slots, setSlots] = useState<(Slot | null)[]>(() =>
    names.map((_, i) => (current?.[i] ? { url: current[i]!, fromServer: true } : null)));
  const [error, setError] = useState("");
  const [over, setOver] = useState(-1);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  /** The first empty slot, so a dropped photo lands where there is room for it. */
  const firstFree = () => {
    const i = slots.findIndex((s) => s === null);
    return i === -1 ? null : i;
  };

  async function take(file: File | undefined, index: number) {
    setError("");
    if (!file) return;
    // Checked before reading it: a 30MB video renamed .jpg should fail instantly, not after a
    // decode attempt that may itself take a while on an old phone.
    if (file.size > MAX_BYTES) {
      setError(`${file.name} is too big. Photos have to be under 10MB.`);
      return;
    }
    if (!file.type.startsWith("image/") || (file.type && !TYPES.includes(file.type))) {
      setError(`${file.name} is not a photo Sagora can read. Use a JPEG, PNG or WebP.`);
      return;
    }
    try {
      const url = await shrink(file);
      setSlots((was) => was.map((s, i) => (i === index ? { url, fromServer: false } : s)));
    } catch {
      setError("That photo could not be read. Try another one.");
    }
  }

  function drop(event: React.DragEvent, index: number) {
    event.preventDefault();
    setOver(-1);
    const files = [...event.dataTransfer.files];
    if (files.length === 0) return;
    // A drop of several at once fills the slots that are free rather than refusing the lot.
    let slot = index;
    for (const file of files) {
      if (slot === null || slot >= names.length) break;
      void take(file, slot);
      const next = slots.findIndex((s, i) => s === null && i > slot);
      if (next === -1) break;
      slot = next;
    }
  }

  const remove = (index: number) => {
    setSlots((was) => was.map((s, i) => (i === index ? null : s)));
    setError("");
    const input = inputs.current[index];
    if (input) input.value = "";
  };

  const filled = slots.filter(Boolean).length;

  return (
    <div className={`field machine-photos${error ? " field--invalid" : ""}`}>
      <span className="field__label">{label}</span>
      {helper ? <p className="field__helper">{helper}</p> : null}
      <div className="machine-photos__slots">
        {names.map((name, i) => {
          const slot = slots[i];
          const target = firstFree();
          return (
            <div key={name}
              className={`machine-photos__slot${slot ? " machine-photos__slot--filled" : ""}${over === i ? " machine-photos__slot--over" : ""}`}
              onDragOver={(ev) => { ev.preventDefault(); setOver(i); }}
              onDragLeave={() => setOver(-1)}
              onDrop={(ev) => drop(ev, slot ? i : (target ?? i))}
            >
              {slot ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a data URL from the
                      file the provider just chose; there is nothing for the image loader to do. */}
                  <img src={slot.url} alt="" className="machine-photos__img" />
                  <div className="machine-photos__actions">
                    <button type="button" className="button button--soft button--inline"
                      onClick={() => inputs.current[i]?.click()}>Replace</button>
                    <button type="button" className="button button--soft button--inline"
                      onClick={() => remove(i)}>Remove</button>
                  </div>
                </>
              ) : (
                <button type="button" className="machine-photos__empty" onClick={() => inputs.current[i]?.click()}>
                  <Icon name="plus" size={22} />
                  <span className="machine-photos__text">
                    {i === 0 ? "Add a photo" : "Add another"}
                  </span>
                  <span className="field__helper">Drag one here, or tap to choose</span>
                </button>
              )}
              <input ref={(el) => { inputs.current[i] = el; }} type="file" accept="image/*"
                className="machine-photos__input" aria-label={i === 0 ? "First photo" : "Second photo"}
                onChange={(ev) => void take(ev.target.files?.[0], i)} />
              {/* An emptied slot posts an empty string, which the server reads as "leave it
                  alone"; removing a saved photo is its own action on the machine's own screen. */}
              <input type="hidden" name={name} value={slot && !slot.fromServer ? slot.url : ""} />
            </div>
          );
        })}
      </div>
      {error ? <p className="field__error">{error}</p> : (
        <p className="field__helper">{filled} of {MAX_PHOTOS} added. JPEG, PNG or WebP, under 10MB each.</p>
      )}
    </div>
  );
}
