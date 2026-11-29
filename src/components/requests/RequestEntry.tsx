"use client";

import { useState } from "react";
import { BookForm } from "./BookForm";
import { VoiceIntake } from "./VoiceIntake";

type Option = { id: string; label: string };

/** Where a half-filled quick request is kept in the browser. Both ways in share it, so trying
 * the voice note and coming back to the form does not start the form over. */
const DRAFT_KEY = "sagora:quick-request";

/**
 * "Make a quick request": fill in the form, or send a voice note — a segmented choice, matching
 * the designer's "How would you like to tell us?" screen (Figma node 152:107/267/546).
 */
export function RequestEntry({ services, districts, service, initial, direct, submissionKey, guest, cancelHref, voiceEnabled = true, embedded = false }: {
  services: readonly Option[]; districts: readonly string[]; service?: string;
  /** Starting answers, from a request being booked again. */
  initial?: Record<string, string>;
  direct?: { id: string; name: string };
  submissionKey: string; guest: boolean; cancelHref: string;
  /** False when GOOGLE_GENERATIVE_AI_API_KEY is unset — the choice simply isn't offered. */
  voiceEnabled?: boolean;
  /**
   * Already inside a window with a title of its own, as it is on a farmer's Book a service.
   * Drops the heading and the box, so there is one card rather than one inside another.
   */
  embedded?: boolean;
}) {
  const [mode, setMode] = useState<"voice" | "form">(voiceEnabled ? "voice" : "form");

  return (
    <div className="request-entry">
      {embedded ? null : (
        <header className="request-entry__head">
          <h2>How would you like to tell us?</h2>
          {/* The break lands after "a" on phones, where the line would otherwise fall badly.
              On wider screens the <br> is hidden and it reads as one line. */}
          <p>Just say what you want in a<br className="only-narrow" /> voice note or fill in a short form.</p>
        </header>
      )}

      {voiceEnabled ? (
        <div className="request-entry__tabs" role="tablist" aria-label="How to send your request">
          <button type="button" role="tab" aria-selected={mode === "voice"} className={`request-entry__tab${mode === "voice" ? " request-entry__tab--active" : ""}`} onClick={() => setMode("voice")}>
            Send a voice note
          </button>
          <button type="button" role="tab" aria-selected={mode === "form"} className={`request-entry__tab${mode === "form" ? " request-entry__tab--active" : ""}`} onClick={() => setMode("form")}>
            Fill a form
          </button>
        </div>
      ) : null}

      {mode === "voice" ? (
        <VoiceIntake services={services} districts={districts} initial={initial} direct={direct} submissionKey={submissionKey} guest={guest} cancelHref={cancelHref} draftKey={DRAFT_KEY} embedded={embedded} />
      ) : embedded ? (
        <BookForm services={services} districts={districts} service={service} initial={initial} direct={direct} submissionKey={submissionKey} guest={guest} cancelHref={cancelHref} draftKey={DRAFT_KEY} />
      ) : (
        // The form keeps its usual boxed card — only the choice screen above sits plain on the page.
        <div className="modal modal--book guest__panel">
          <BookForm services={services} districts={districts} service={service} initial={initial} direct={direct} submissionKey={submissionKey} guest={guest} cancelHref={cancelHref} draftKey={DRAFT_KEY} />
        </div>
      )}
    </div>
  );
}
