import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "./db";
import { enqueue } from "./outbox";
import { siteUrl } from "./site";

/**
 * Sagora's own analytics, for the admin Analytics screen (Joseph, 8 Dec 2026).
 *
 * First-party and small on purpose. A hosted product would mean an account with a third party and
 * visitors' browsing sent to it, both of which are Joseph's to decide, not the code's. This keeps
 * everything in Sagora's own database:
 *
 *  - screens visited and time on each, only for visitors who accepted analytics cookies;
 *  - who signed in and when, kept as a security record whatever the cookie choice;
 *  - how far people got through registering, read from the records registration already writes,
 *    so it needs no tracking at all.
 */

export const CONSENT_COOKIE = "sagora_consent";
export const VISITOR_COOKIE = "sagora_vid";

export type Device = "mobile" | "tablet" | "desktop";

export function deviceOf(userAgent: string | null | undefined): Device {
  const ua = (userAgent ?? "").toLowerCase();
  if (/ipad|tablet|(android(?!.*mobile))/.test(ua)) return "tablet";
  if (/mobi|iphone|android|opera mini|blackberry/.test(ua)) return "mobile";
  return "desktop";
}

/**
 * The screen, never the thing on it: ids, references and query strings are taken out, so a
 * request number or a person's id is never stored and "/farmer/requests/:id" counts as one screen.
 */
export function screenOf(path: string): string {
  const bare = path.split(/[?#]/)[0] || "/";
  return bare
    .split("/")
    .map((part) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(part) || /^SG-\d+$/i.test(part) || /^\d{3,}$/.test(part) || part.length > 40
        ? ":id"
        : part)
    .join("/")
    .slice(0, 120) || "/";
}

const audienceOf = (path: string, role: string | null): string =>
  role === "admin" || role === "staff" ? "staff"
    : role === "farmer" ? "farmer"
      : role === "provider" ? "provider"
        : path.startsWith("/provider") ? "provider"
          : path.startsWith("/farmer") ? "farmer"
            : "public";

export async function recordView(input: {
  visitorId: string; userId: string | null; role: string | null; path: string; userAgent: string | null;
}): Promise<string> {
  const id = randomUUID();
  await db.run(`INSERT INTO page_view (id, visitor_id, user_id, audience, path, device, entered_at, seconds)
       VALUES (?,?,?,?,?,?,?,0)`,
    id, input.visitorId.slice(0, 64), input.userId, audienceOf(input.path, input.role), screenOf(input.path),
    deviceOf(input.userAgent), new Date().toISOString());
  return id;
}

/** Time on a screen, sent as the visitor leaves it. Capped at half an hour: a tab left open overnight is not reading. */
export async function finishView(id: string, visitorId: string, seconds: number): Promise<void> {
  const s = Math.max(0, Math.min(1800, Math.round(seconds)));
  await db.run("UPDATE page_view SET seconds=? WHERE id=? AND visitor_id=?", s, id, visitorId.slice(0, 64));
}

export async function recordSignIn(userId: string, userAgent: string | null | undefined): Promise<void> {
  await db.run("INSERT INTO sign_in_event (id, user_id, at, device) VALUES (?,?,?,?)",
    randomUUID(), userId, new Date().toISOString(), deviceOf(userAgent));
}

/* ------------------------------------------------------------------ the report */

const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();

export type Report = {
  since: string;
  visitorsByDay: { day: string; visitors: number; views: number }[];
  devices: { device: string; visitors: number }[];
  screens: { path: string; views: number; avgSeconds: number; exits: number }[];
  signInsByDay: { day: string; signIns: number }[];
  recentSignIns: { at: string; name: string; email: string; role: string; device: string }[];
  providerFunnel: { step: string; people: number }[];
  farmerFunnel: { step: string; people: number }[];
  stalled: { name: string; email: string; since: string; reminded: string }[];
  consented: number;
};

export async function report(days = 30): Promise<Report> {
  const since = daysAgo(days);
  const views = await db.all<{ visitor_id: string; path: string; device: string; entered_at: string; seconds: number }>(
    "SELECT visitor_id, path, device, entered_at, seconds FROM page_view WHERE entered_at >= ? ORDER BY visitor_id, entered_at", since);

  // Visitors and views per day.
  const perDay = new Map<string, { visitors: Set<string>; views: number }>();
  for (const v of views) {
    const d = v.entered_at.slice(0, 10);
    const row = perDay.get(d) ?? { visitors: new Set<string>(), views: 0 };
    row.visitors.add(v.visitor_id);
    row.views++;
    perDay.set(d, row);
  }
  const visitorsByDay: Report["visitorsByDay"] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = daysAgo(i).slice(0, 10);
    const row = perDay.get(d);
    visitorsByDay.push({ day: d, visitors: row?.visitors.size ?? 0, views: row?.views ?? 0 });
  }

  const byDevice = new Map<string, Set<string>>();
  for (const v of views) byDevice.set(v.device, (byDevice.get(v.device) ?? new Set()).add(v.visitor_id));
  const devices = [...byDevice].map(([device, s]) => ({ device, visitors: s.size })).sort((a, b) => b.visitors - a.visitors);

  // Screens: views, average time, and how often it was the last screen of a visit (where people leave).
  const screen = new Map<string, { views: number; seconds: number; timed: number; exits: number }>();
  for (let i = 0; i < views.length; i++) {
    const v = views[i];
    const s = screen.get(v.path) ?? { views: 0, seconds: 0, timed: 0, exits: 0 };
    s.views++;
    if (v.seconds > 0) { s.seconds += v.seconds; s.timed++; }
    const next = views[i + 1];
    // A visit ends when the next view is another visitor's, or more than half an hour later.
    if (!next || next.visitor_id !== v.visitor_id || Date.parse(next.entered_at) - Date.parse(v.entered_at) > 1800_000) s.exits++;
    screen.set(v.path, s);
  }
  const screens = [...screen].map(([path, s]) => ({ path, views: s.views, avgSeconds: s.timed ? Math.round(s.seconds / s.timed) : 0, exits: s.exits }))
    .sort((a, b) => b.views - a.views).slice(0, 25);

  const signIns = await db.all<{ at: string }>("SELECT at FROM sign_in_event WHERE at >= ?", since);
  const signPerDay = new Map<string, number>();
  for (const s of signIns) signPerDay.set(s.at.slice(0, 10), (signPerDay.get(s.at.slice(0, 10)) ?? 0) + 1);
  const signInsByDay = visitorsByDay.map((d) => ({ day: d.day, signIns: signPerDay.get(d.day) ?? 0 }));

  const recentSignIns = (await db.all<{ at: string; name: string; email: string; role: string | null; device: string }>(
    `SELECT e.at, u.name, u.email, u.role, e.device FROM sign_in_event e JOIN "user" u ON u.id = e.user_id
      ORDER BY e.at DESC LIMIT 40`)).map((r) => ({ ...r, role: r.role ?? "provider" }));

  // Registration, from what it writes. No tracking involved.
  const n = async (sql: string, ...p: unknown[]) => Number((await db.get<{ n: number }>(sql, ...p))?.n ?? 0);
  const providerFunnel = [
    { step: "Created an account", people: await n(`SELECT COUNT(*) AS n FROM "user" WHERE COALESCE(role,'provider')='provider'`) },
    { step: "Confirmed their email", people: await n(`SELECT COUNT(*) AS n FROM "user" WHERE COALESCE(role,'provider')='provider' AND "emailVerified"=?`, true) },
    { step: "Started setting up", people: await n("SELECT COUNT(*) AS n FROM provider_business") },
    { step: "Added a machine", people: await n("SELECT COUNT(DISTINCT business_id) AS n FROM equipment") },
    { step: "Sent for review", people: await n("SELECT COUNT(*) AS n FROM provider_business WHERE status IN ('submitted','changes_requested','approved','rejected')") },
    { step: "Approved", people: await n("SELECT COUNT(*) AS n FROM provider_business WHERE status='approved'") },
  ];
  const farmerFunnel = [
    { step: "Created an account", people: await n(`SELECT COUNT(*) AS n FROM "user" WHERE role='farmer'`) },
    { step: "Confirmed their email", people: await n(`SELECT COUNT(*) AS n FROM "user" WHERE role='farmer' AND "emailVerified"=?`, true) },
    { step: "Sent a request", people: await n("SELECT COUNT(DISTINCT farmer_id) AS n FROM service_request WHERE farmer_id IS NOT NULL") },
    { step: "Accepted a quote", people: await n("SELECT COUNT(DISTINCT r.farmer_id) AS n FROM agreement a JOIN service_request r ON r.id = a.request_id WHERE r.farmer_id IS NOT NULL") },
    { step: "Paid", people: await n("SELECT COUNT(DISTINCT r.farmer_id) AS n FROM booking b JOIN service_request r ON r.id = b.request_id WHERE r.farmer_id IS NOT NULL") },
  ];

  const stalled = (await db.all<{ name: string; email: string; updated_at: string; reminder_sent_at: string }>(
    `SELECT b.name, u.email, b.updated_at, b.reminder_sent_at FROM provider_business b JOIN "user" u ON u.id = b.user_id
      WHERE b.status='draft' AND b.updated_at < ? ORDER BY b.updated_at DESC LIMIT 50`, daysAgo(STALL_DAYS)))
    .map((r) => ({ name: r.name, email: r.email, since: r.updated_at, reminded: r.reminder_sent_at }));

  const consented = new Set(views.map((v) => v.visitor_id)).size;
  return { since, visitorsByDay, devices, screens, signInsByDay, recentSignIns, providerFunnel, farmerFunnel, stalled, consented };
}

/* ------------------------------------------------- the reminder, off unless switched on */

/** How long a set-up has to sit untouched before it counts as stopped. */
export const STALL_DAYS = 3;

/** Off by default. ABANDONED_REG_EMAILS=on switches it on; nothing else does. */
export const remindersOn = () => process.env.ABANDONED_REG_EMAILS?.trim() === "on";

/**
 * One email to each provider whose set-up has sat untouched for STALL_DAYS, and never a second.
 * Run by the daily cron. Does nothing at all unless switched on.
 */
export async function remindStalledProviders(): Promise<number> {
  if (!remindersOn()) return 0;
  const rows = await db.all<{ id: string; name: string; email: string }>(
    `SELECT b.id, b.name, u.email FROM provider_business b JOIN "user" u ON u.id = b.user_id
      WHERE b.status='draft' AND b.reminder_sent_at='' AND b.updated_at < ? LIMIT 100`, daysAgo(STALL_DAYS));
  let sent = 0;
  for (const r of rows) {
    const id = await enqueue({
      kind: "setup.reminder",
      to: r.email,
      subject: "Finish setting up your business on Sagora",
      text:
        `You started setting up ${r.name} on Sagora but have not sent it for review yet.\n\n` +
        `Everything you entered is saved. Pick up where you left off: ${siteUrl()}/provider/setup\n\n` +
        "If you need help, reply to this email and the Sagora team will get back to you.",
      dedupeKey: `setup.reminder:${r.id}`,
    });
    await db.run("UPDATE provider_business SET reminder_sent_at=? WHERE id=?", new Date().toISOString(), r.id);
    if (id) sent++;
  }
  return sent;
}
