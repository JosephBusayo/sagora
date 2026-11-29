import { timingSafeEqual } from "node:crypto";
import { logError } from "@/lib/log";
import { settleSession } from "@/lib/online-payments";
import { settlePayout } from "@/lib/monime-payouts";

export const dynamic = "force-dynamic";

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Monime's notices about checkouts and payouts.
 *
 * A notice is only a nudge. It carries the secret Sagora gave Monime when the notices were set
 * up, and even then Sagora reads the checkout or the payout back from Monime's API before
 * recording anything. A forged notice can make Sagora look, never pay.
 *
 * Payout notices are matched on the `payout.` prefix alone, because Monime's published reference
 * does not name its payout events. Whatever they turn out to be called, the read-back decides —
 * and a release whose notice never arrives is still settled by the sweep on the payments screen.
 */
export async function POST(req: Request) {
  const secret = process.env.MONIME_WEBHOOK_SECRET?.trim();
  if (!secret || !same(req.headers.get("x-sagora-webhook-secret") ?? "", secret)) {
    return new Response("Unauthorized", { status: 401 });
  }
  let body: { event?: { name?: string }; object?: { id?: string; type?: string }; data?: { id?: string } };
  try {
    body = await req.json();
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const name = body.event?.name ?? "";
  const id = body.object?.id ?? body.data?.id ?? "";
  if (!id) return Response.json({ ignored: true });
  // Any payout notice at all, whatever Monime calls it: the name is only a hint to go and look,
  // and the payout is read back from the API before a release is marked sent.
  if (name.startsWith("payout.")) {
    try {
      return Response.json({ result: await settlePayout(id) });
    } catch (err) {
      logError("monime.webhook.payout", err);
      return new Response("Try again", { status: 503 });
    }
  }
  if (!name.startsWith("checkout_session.")) return Response.json({ ignored: true });
  try {
    return Response.json({ result: await settleSession(id) });
  } catch (err) {
    // Monime retries a failed notice, which is what is wanted while its API is unreachable.
    logError("monime.webhook", err);
    return new Response("Try again", { status: 503 });
  }
}
