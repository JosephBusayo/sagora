"use client";

import { Icon } from "./Icon";

/**
 * The close button every window carries in its top corner.
 *
 * QA-06 (8 Dec 2026): on a 320 or 390px phone a long window — Add machine, a job, a request —
 * scrolled its Cancel button out of sight, and a phone has no Escape key and often no backdrop
 * left to tap. This stays pinned to the top of the window as it scrolls, is a real button with a
 * name a screen reader can say, and is big enough for a thumb.
 */
export function ModalClose({ onClose, label = "Close window" }: { onClose: () => void; label?: string }) {
  return (
    <button type="button" className="modal__close" aria-label={label} onClick={onClose}>
      <Icon name="close" size={20} />
    </button>
  );
}
