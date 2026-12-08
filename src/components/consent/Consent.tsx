"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import "./consent.css";

/**
 * The cookie choice, and the screen counting that waits on it (Joseph, 8 Dec 2026).
 *
 * Essential cookies — the ones that keep somebody signed in and hold a half-filled form — need no
 * choice and get none. Counting which screens are used does, so nothing is counted until the
 * visitor presses Accept, and "Essential only" is as easy to press as Accept. The choice is kept
 * for a year; clearing cookies brings the question back.
 */
const CONSENT = "sagora_consent";
const VISITOR = "sagora_vid";
const YEAR = 60 * 60 * 24 * 365;

const read = (name: string) =>
  document.cookie.split("; ").find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";
const write = (name: string, value: string, maxAge: number) => {
  document.cookie = `${name}=${value}; Max-Age=${maxAge}; Path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
};

export function Consent({ privacyHref = "/privacy-policy" }: { privacyHref?: string }) {
  const [choice, setChoice] = useState<"unknown" | "accepted" | "rejected" | null>(null);
  useEffect(() => {
    const c = read(CONSENT);
    setChoice(c === "accepted" || c === "rejected" ? c : "unknown"); // eslint-disable-line react-hooks/set-state-in-effect
  }, []);

  // While the card is up, the page gets room at the bottom for it, so it never sits over the last
  // button of a form. An open dialog is drawn above it (see consent.css).
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = card.current;
    if (choice !== "unknown" || !el) return;
    const body = document.body;
    const before = body.style.paddingBottom;
    const fit = () => {
      body.style.paddingBottom = `${el.offsetHeight + 24}px`;
      body.style.setProperty("--consent-space", `${el.offsetHeight + 8}px`);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => { window.removeEventListener("resize", fit); body.style.paddingBottom = before; body.style.removeProperty("--consent-space"); };
  }, [choice]);

  const decide = (accepted: boolean) => {
    write(CONSENT, accepted ? "accepted" : "rejected", YEAR);
    if (accepted && !read(VISITOR)) write(VISITOR, crypto.randomUUID(), YEAR);
    if (!accepted) write(VISITOR, "", 0);
    setChoice(accepted ? "accepted" : "rejected");
  };

  return (
    <>
      {choice === "accepted" ? <Tracker /> : null}
      {choice === "unknown" ? (
        <div ref={card} className="consent" role="region" aria-label="Cookie choice">
          <p className="consent__text">
            Sagora uses cookies to keep you signed in. With your permission, we also count which
            screens are used, to make Sagora better. <a href={privacyHref}>Privacy policy</a>
          </p>
          <div className="consent__actions">
            <button type="button" className="consent__button" onClick={() => decide(false)}>Essential only</button>
            <button type="button" className="consent__button consent__button--accept" onClick={() => decide(true)}>Accept</button>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** One record per screen opened, and the time spent on it, sent as it is left. */
function Tracker() {
  const path = usePathname();
  const current = useRef<{ id: string; at: number } | null>(null);

  useEffect(() => {
    const leave = () => {
      const c = current.current;
      if (!c) return;
      current.current = null;
      const body = JSON.stringify({ id: c.id, seconds: (Date.now() - c.at) / 1000 });
      if (!navigator.sendBeacon?.("/api/track", body)) void fetch("/api/track", { method: "POST", body, keepalive: true });
    };
    let cancelled = false;
    void fetch("/api/track", { method: "POST", body: JSON.stringify({ path }) })
      .then((r) => (r.ok && r.status === 200 ? r.json() : null))
      .then((j: { id?: string } | null) => { if (!cancelled && j?.id) current.current = { id: j.id, at: Date.now() }; })
      .catch(() => undefined);
    const hidden = () => { if (document.visibilityState === "hidden") leave(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", leave);
    return () => {
      cancelled = true;
      leave();
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", leave);
    };
  }, [path]);
  return null;
}
