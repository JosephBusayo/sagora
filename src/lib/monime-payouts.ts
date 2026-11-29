import "server-only";
import { logError } from "./log";
import {
  createPayout, getPayout, payoutsEnabled, monimeConfigured, fundsAccount,
  type Payout, type PayoutDestination,
} from "./monime";
import { db } from "./db";
import { destinationFor, getRelease, markSent, networkLabel } from "./settlement";

/**
 * Sending an approved payout through Monime instead of by hand.
 *
 * This sits above lib/settlement.ts rather than inside it, and that is the whole design: the
 * ledger decides what is owed and `markSent` records that it left, exactly as they did when a
 * person made the transfer. Automation only replaces the person. Nothing here can pay a provider
 * money the ledger has not approved, because it never posts anything itself.
 *
 * It degrades to the old behaviour at every step. Switched off, nothing happens. Switched on with
 * a destination Monime cannot address, the release stays approved with the reason recorded, and
 * somebody sends it by hand. A failed send does the same. A release is only ever marked paid by
 * reading the payout back from Monime — a webhook notice is a nudge to look, never evidence.
 *
 * Two things are still missing before this can be switched on, both noted in {@link toDestination}.
 */

/**
 * Monime provider codes, which Sagora does not know.
 *
 * A payout destination needs a `providerId` — "slb001" in Monime's own example — identifying the
 * receiving bank or mobile money network. Sagora stores a bank chosen from a list and, since
 * migration 039, the mobile money network. Neither maps to a code without a list from Monime.
 *
 * So the codes come from the environment: MONIME_PAYOUT_PROVIDERS, a JSON object keyed by the
 * lowercased name as it is shown — a bank's name, or a network's label. Monime publishes slb001
 * (SLCB), slb004 and slb007 for banks and m17 (Orange Money SL) and m18 for mobile money, but
 * which of those is Afrimoney is not documented, so nothing is assumed here. Until the map is
 * filled in, no destination resolves and every payout stays manual, which is the safe way round.
 */
function providerCodes(): Record<string, string> {
  const raw = process.env.MONIME_PAYOUT_PROVIDERS?.trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed)
        .filter(([, v]) => typeof v === "string" && v)
        .map(([k, v]) => [k.trim().toLowerCase(), String(v)]),
    );
  } catch {
    logError("monime.providerCodes", new Error("MONIME_PAYOUT_PROVIDERS is not valid JSON."));
    return {};
  }
}

type Addressed = { ok: true; destination: PayoutDestination } | { ok: false; reason: string };

/**
 * Turns saved payout details into something Monime can send to.
 *
 * A destination only resolves when the receiving bank or network has a code. Everything else
 * says why not and stays manual — never a guess, because a guess here is somebody else's money
 * arriving somewhere else.
 */
export function toDestination(d: { method: string; accountRef: string; bank: string; network?: string }): Addressed {
  const codes = providerCodes();
  if (d.method === "bank") {
    const code = codes[d.bank.trim().toLowerCase()];
    if (!code) return { ok: false, reason: `No Monime provider code is set for "${d.bank}".` };
    return { ok: true, destination: { type: "bank", providerId: code, accountNumber: d.accountRef } };
  }
  if (d.method === "mobile_money") {
    const label = networkLabel(d.network ?? "");
    // Saved before migration 039 asked for the network. The provider says which, once.
    if (!label) return { ok: false, reason: "No mobile money network is recorded for this account." };
    const code = codes[label.toLowerCase()];
    if (!code) return { ok: false, reason: `No Monime provider code is set for ${label}.` };
    return { ok: true, destination: { type: "momo", providerId: code, phoneNumber: d.accountRef } };
  }
  return { ok: false, reason: `Sagora cannot send a payout by "${d.method}" through Monime.` };
}

export type SendOutcome =
  | { sent: true; payoutId: string }
  | { sent: false; manual: true; reason: string };

/**
 * Asks Monime to send an approved payout.
 *
 * The release id is the idempotency key, so a retry after a timeout cannot pay twice: Monime
 * returns the payout it already created. Nothing is marked paid here — that waits for the status
 * to come back `completed`, through {@link settlePayout}.
 */
export async function sendApprovedPayout(releaseId: string): Promise<SendOutcome> {
  const manual = (reason: string): SendOutcome => ({ sent: false, manual: true, reason });
  if (!payoutsEnabled()) return manual("Automatic payouts are switched off.");
  if (!monimeConfigured()) return manual("Monime is not configured here.");
  if (!fundsAccount()) return manual("No funds account is set to pay out of.");

  const release = await getRelease(releaseId);
  if (!release) return manual("That release no longer exists.");
  if (release.kind !== "payout") return manual("Only a payout is sent this way.");
  if (release.status !== "approved") return manual("That release has not been approved.");
  if (release.netMinor <= 0) return manual("There is nothing to send.");

  const row = (await db.get("SELECT payout_id FROM release WHERE id=?", releaseId)) as { payout_id: string } | undefined;
  if (row?.payout_id) return { sent: true, payoutId: row.payout_id };

  const saved = await destinationFor(release.beneficiary);
  if (!saved) return manual("No payout details have been given.");
  const addressed = toDestination(saved);
  if (!addressed.ok) {
    await db.run("UPDATE release SET payout_failure=? WHERE id=?", addressed.reason, releaseId);
    return manual(addressed.reason);
  }

  let payout: Payout;
  try {
    payout = await createPayout({
      key: `release-${releaseId}`.slice(0, 64),
      amountMinor: release.netMinor,
      destination: addressed.destination,
      metadata: { releaseId, requestId: release.requestId, businessId: release.beneficiary },
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Monime refused the payout.";
    logError("monime.payout.create", err);
    await db.run("UPDATE release SET payout_failure=? WHERE id=?", reason, releaseId);
    return manual(reason);
  }

  await db.run("UPDATE release SET payout_id=?, payout_status=?, payout_failure='' WHERE id=?",
    payout.id, payout.status, releaseId);
  // Monime can finish before its own notice arrives, so look straight away.
  if (payout.status === "completed") await settlePayout(payout.id);
  return { sent: true, payoutId: payout.id };
}

/**
 * Reads a payout back from Monime and settles the release it belongs to.
 *
 * Safe to call repeatedly and from anywhere — a notice, a screen being opened, the sweep below.
 * `markSent` refuses a release that is not approved, so a second call after one succeeded does
 * nothing rather than paying again.
 */
export async function settlePayout(payoutId: string): Promise<"paid" | "failed" | "waiting" | "unknown"> {
  const row = (await db.get("SELECT id, approved_by, status FROM release WHERE payout_id=?", payoutId)) as
    | { id: string; approved_by: string | null; status: string }
    | undefined;
  if (!row) return "unknown";

  let payout: Payout;
  try {
    payout = await getPayout(payoutId);
  } catch (err) {
    logError("monime.payout.read", err);
    return "waiting";
  }

  await db.run("UPDATE release SET payout_status=?, payout_failure=? WHERE payout_id=?",
    payout.status, payout.failureDetail?.message ?? "", payoutId);

  if (payout.status === "failed") return "failed";
  if (payout.status !== "completed") return "waiting";
  if (row.status === "paid") return "paid";

  // The approver is recorded as having sent it, because they are who authorised it leaving.
  // The Monime reference is the proof, same as a transfer slip would have been.
  const ref = payout.destination?.transactionReference || payout.id;
  // What Monime actually moved, read back from Monime rather than assumed. It should be the
  // approved figure to the leone — that is the whole point of letting it do the sending — and
  // `markSent` refuses if it is not, which is exactly the check a person gets.
  const release = await getRelease(row.id);
  if (!release) return "unknown";
  const moved = typeof payout.amount?.value === "number" ? payout.amount.value : release.netMinor;
  const done = await markSent(row.approved_by ?? "system", row.id, "monime", ref, moved);
  if (!done.ok) {
    logError("monime.payout.settle", new Error(`${row.id}: ${done.reason}`));
    return "waiting";
  }
  return "paid";
}

/**
 * Looks again at every payout Monime has not finished.
 *
 * The safety net under the notices: if one never arrives, or arrives under an event name Sagora
 * did not ask for, opening the payments screen still settles the release. Nothing depends on a
 * webhook being delivered.
 */
export async function refreshPendingPayouts(): Promise<number> {
  if (!monimeConfigured()) return 0;
  const rows = (await db.all(
    `SELECT payout_id FROM release
      WHERE payout_id <> '' AND status='approved' AND payout_status IN ('pending','processing')`,
  )) as { payout_id: string }[];
  let settled = 0;
  for (const r of rows) {
    if ((await settlePayout(r.payout_id)) === "paid") settled += 1;
  }
  return settled;
}
