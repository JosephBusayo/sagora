"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

/**
 * The small info icon beside a label, explaining what a field is for.
 *
 * Karim, 28 Nov 2026: some fields need a sentence of explanation and there is nowhere to put it.
 * Helper text under the box is the right place when the explanation always matters; this is for
 * the ones where it matters once — "Your own reference" means nothing until somebody asks, and
 * then it needs a whole sentence.
 *
 * Built so it works for everyone, which rules out hover alone:
 *
 *  - It is a real button, so it is reachable by keyboard and announced by a screen reader.
 *  - Pointer users get it on hover; everyone gets it on focus; touch users get it on tap, which
 *    hover would never have given them.
 *  - Escape closes it, and so does a tap anywhere else on the page.
 *  - The text is tied to the control with aria-describedby, so a screen reader reads the field
 *    and its explanation together rather than announcing a stray button.
 *
 * `for` is the id of the input it explains. Without one it still works, just as a standalone
 * note — `Field` passes its own id, so a hint on a field is always connected to it.
 */
export function Hint({ children, label = "What is this?", htmlFor }: {
  children: React.ReactNode;
  /** What the button itself is called, for anyone who cannot see the icon. */
  label?: string;
  htmlFor?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  /**
   * Nudged back on screen when it would hang off the edge.
   *
   * The bubble is centred on its icon, which is right until the icon sits near the edge of a
   * phone: at 375px a hint on a long label ran 13px past the right-hand side, so the last words
   * of the explanation were unreadable. Measured rather than guessed at in CSS, because how far
   * it overhangs depends on the label's length and the viewport, and `max-width` alone cannot
   * move something that is centred on the wrong point.
   */
  useLayoutEffect(() => {
    const el = bubble.current;
    if (!el) return;
    el.style.marginLeft = "";
    el.style.removeProperty("--hint-arrow");
    if (!open) return;
    const margin = 12;
    const r = el.getBoundingClientRect();
    const shift = r.right > window.innerWidth - margin ? -(r.right - (window.innerWidth - margin))
      : r.left < margin ? margin - r.left
      : 0;
    if (!shift) return;
    // Written straight to the node rather than held in state: it is a measurement of what the
    // browser already laid out, and putting it through a render would lay it out again to reach
    // the same answer.
    el.style.marginLeft = `${Math.round(shift)}px`;
    // The arrow moves back by as much as the bubble moved, so it still points at the icon.
    el.style.setProperty("--hint-arrow", `calc(50% - ${Math.round(shift)}px)`);
  }, [open]);

  // The explained input points at the text, so it is read out as part of the field.
  useEffect(() => {
    if (!htmlFor) return;
    const el = document.getElementById(htmlFor);
    if (!el) return;
    const was = el.getAttribute("aria-describedby");
    const next = was ? `${was} ${id}` : id;
    el.setAttribute("aria-describedby", next);
    return () => {
      if (was) el.setAttribute("aria-describedby", was);
      else el.removeAttribute("aria-describedby");
    };
  }, [htmlFor, id]);

  return (
    // data-prose-skip: a hint explains a label, it is not part of it. Anything reading a
    // label as prose — the Check first panel, for one — leaves this out.
    <span className="hint" ref={box} data-prose-skip>
      <button
        type="button"
        className="hint__button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        <Icon name="info" size={15} />
      </button>
      {/* Always in the page rather than mounted on open: a screen reader following
          aria-describedby needs to find it whether or not it is on screen. */}
      <span id={id} role="tooltip" ref={bubble}
        className={`hint__bubble${open ? " hint__bubble--open" : ""}`}>
        {children}
      </span>
    </span>
  );
}
