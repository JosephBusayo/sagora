import { logError } from "./log";
import "server-only";
import { randomUUID } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { db } from "./db";
import { sendEmail } from "./email";
import { pushConfigured, pushToEmail } from "./push";
import { siteUrl } from "./site";

/**
 * The notification outbox.
 *
 * Brief rule: "events are saved first, then sent with retries and duplicate protection.
 * Saving a request/quote/payment must never depend on email delivery. Failed sends show in a
 * staff queue with an owner."
 *
 * So writing a notification is a plain database insert inside the caller's own work. Sending
 * happens afterwards and can fail, retry, or end up in the staff queue, without ever rolling
 * back the thing that caused it.
 */

/** Give up after this many tries and hand it to the staff queue. */
const MAX_ATTEMPTS = 5;

export type Message = {
  to: string;
  subject: string;
  text: string;
  /** What kind of event this is, for the staff queue: "verification", "quote.sent", … */
  kind: string;
  /**
   * Optional. If two events would send the same message twice — a retried form post, a
   * duplicate webhook — give them the same key and only the first is stored.
   */
  dedupeKey?: string;
};

/**
 * Saves the message. Never sends, never throws for delivery reasons, so callers can treat it
 * as part of their own transaction. Returns null when the dedupe key was already used.
 */
export async function enqueue(message: Message): Promise<string | null> {
  const id = randomUUID();
  const now = new Date().toISOString();
  try {
    await db.run(`INSERT INTO notification_outbox (id, recipient, subject, body, kind, dedupe_key, next_attempt_at, created_at)
       VALUES (?,?,?,?,?,?,?,?)`, id, message.to, message.subject, message.text, message.kind, message.dedupeKey ?? null, now, now);
    return id;
  } catch {
    return null; // duplicate key: the message is already queued or sent
  }
}

type Row = { id: string; recipient: string; subject: string; body: string; attempts: number };

/** Minutes to wait before trying again: 1, 2, 4, 8, 16. */
const backoffMinutes = (attempts: number) => Math.min(2 ** attempts, 16);

/**
 * Sends what is due. Safe to call concurrently: each row is claimed by a conditional update,
 * so two drains cannot send the same message twice.
 */
export async function drain(limit = 25): Promise<{ sent: number; failed: number }> {
  const now = new Date().toISOString();
  // A sign-in code outlives its use within minutes. Sending one late only confuses people.
  await db.run(`UPDATE notification_outbox SET status='failed', last_error='Expired before it could be sent'
       WHERE status='pending' AND (kind LIKE 'otp.%' OR kind='staff.mfa') AND created_at < ?`, new Date(Date.now() - 15 * 60_000).toISOString());
  const due = await db.all(`SELECT id, recipient, subject, body, attempts FROM notification_outbox
       WHERE status='pending' AND next_attempt_at <= ? ORDER BY created_at ASC LIMIT ?`, now, limit) as Row[];

  let sent = 0;
  let failed = 0;
  for (const row of due) {
    // Claim it: if another drain got here first, changes is 0 and we skip.
    const claimed = await db.run("UPDATE notification_outbox SET attempts = attempts + 1 WHERE id=? AND status='pending' AND attempts=?", row.id, row.attempts);
    if (!claimed.changes) continue;

    try {
      // The row's own id is the key: one outbox row is one email, however many times this loop
      // has to try it. See the note on Email.idempotencyKey.
      await sendEmail({ to: row.recipient, subject: row.subject, text: row.body, idempotencyKey: row.id });
      await db.run("UPDATE notification_outbox SET status='sent', sent_at=?, last_error='' WHERE id=?", new Date().toISOString(), row.id);
      sent++;
    } catch (err) {
      const attempts = row.attempts + 1;
      const message = String(err instanceof Error ? err.message : err).slice(0, 300);
      logError("outbox.send", message);
      if (attempts >= MAX_ATTEMPTS) {
        await db.run("UPDATE notification_outbox SET status='failed', last_error=? WHERE id=?", message, row.id);
      } else {
        const next = new Date(Date.now() + backoffMinutes(attempts) * 60_000).toISOString();
        await db.run("UPDATE notification_outbox SET last_error=?, next_attempt_at=? WHERE id=?", message, next, row.id);
      }
      failed++;
    }
  }
  return { sent, failed };
}

/**
 * Save and then try to send, without making the caller wait or fail. This is what application
 * code calls: the message is durable the moment this returns.
 */
/**
 * The outbox speaks in emails - a subject, and a body with greetings and sign-offs. A phone
 * notification is one line on a lock screen, so the body is cut back to its first paragraph.
 *
 * Swallows everything. A phone that cannot be reached must never stop an email being sent.
 */
async function pushForMessage(message: Message): Promise<void> {
  try {
    if (!pushConfigured()) return;
    const opening = message.text.split(/\n\s*\n/)[0].replace(/\s+/g, " ").trim();
    await pushToEmail(message.to, {
      title: message.subject,
      body: opening.length > 160 ? `${opening.slice(0, 157)}…` : opening,
      url: siteUrl(),
    });
  } catch {
    // Nothing to do, and nothing that should surface: the email is the promise that matters.
  }
}

export async function notify(message: Message): Promise<void> {
  const id = await enqueue(message);
  if (!id) return;
  // The phone, as well as the inbox. A farmer with no email address hears nothing otherwise,
  // and this is the one thing the app can do that the website cannot. Never awaited, and it
  // cannot throw: the email is what was promised, the buzz is a bonus.
  waitUntil(pushForMessage(message));
  // On Vercel an instance is frozen once the response is sent, which would stop a send halfway
  // or before it starts. waitUntil keeps it alive until the send finishes; elsewhere it is harmless.
  waitUntil(drain().catch(() => {
    // The message is saved. A later drain, or the staff queue, will deal with it.
  }));
}

/**
 * Vercel's free plan runs the scheduled send only once a day, so ordinary page views also move
 * the queue on: at most once a minute per server instance, and only when something is due.
 */
let lastNudge = 0;
export function nudge(): void {
  if (Date.now() - lastNudge < 60_000) return;
  lastNudge = Date.now();
  waitUntil((async () => {
    const due = await db.get("SELECT id FROM notification_outbox WHERE status='pending' AND next_attempt_at <= ? LIMIT 1", new Date().toISOString());
    if (due) await drain();
  })().catch(() => {
    // Saved messages wait for the next nudge, the schedule or the staff queue.
  }));
}

/* ------------------------------------------------------------ staff queue */

export type OutboxRow = {
  id: string; recipient: string; subject: string; kind: string; status: string;
  attempts: number; lastError: string; createdAt: string; nextAttemptAt: string;
};

export async function listProblems(): Promise<OutboxRow[]> {
  const rows = await db.all(`SELECT id, recipient, subject, kind, status, attempts, last_error, created_at, next_attempt_at
       FROM notification_outbox
       WHERE status='failed' OR (status='pending' AND attempts > 0)
       ORDER BY created_at DESC LIMIT 100`,) as Record<string, string | number>[];
  return rows.map((r) => ({
    id: String(r.id), recipient: String(r.recipient), subject: String(r.subject), kind: String(r.kind),
    status: String(r.status), attempts: Number(r.attempts), lastError: String(r.last_error),
    createdAt: String(r.created_at), nextAttemptAt: String(r.next_attempt_at),
  }));
}

export async function counts(): Promise<{ pending: number; failed: number; sent: number }> {
  const rows = await db.all("SELECT status, COUNT(*) AS n FROM notification_outbox GROUP BY status") as { status: string; n: number }[];
  const by = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
  return { pending: by.pending ?? 0, failed: by.failed ?? 0, sent: by.sent ?? 0 };
}

/** Staff pushing a failed message back into the queue for another try. */
export async function retry(id: string): Promise<boolean> {
  const res = await db.run("UPDATE notification_outbox SET status='pending', attempts=0, next_attempt_at=?, last_error='' WHERE id=? AND status='failed'", new Date().toISOString(), id);
  return res.changes > 0;
}
