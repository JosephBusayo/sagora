"use server";

import { redirect } from "next/navigation";
import { requesterFor } from "@/lib/requester";
import { monimeOfferedTo } from "@/lib/monime";
import { startCheckout, type Share } from "@/lib/online-payments";

/**
 * "Pay now": opens Monime's payment page. A plain redirect, so it works without JavaScript.
 *
 * The farmer chooses between the part that confirms the booking and the whole bill, and the
 * button says which it is. All that reaches here is which of the two — the amount itself is
 * worked out on the server from the agreement, because a number posted by a browser is a number
 * somebody can change.
 */
export async function payOnlineAction(fd: FormData) {
  const requestId = String(fd.get("requestId") ?? "");
  const share: Share = String(fd.get("share") ?? "") === "deposit" ? "deposit" : "full";
  const who = await requesterFor(requestId);
  if (!monimeOfferedTo(who.email)) redirect(who.page);
  const started = await startCheckout(who.actor, requestId, who.paidPath, share);
  if (!started.ok) redirect(`${who.page}?error=${encodeURIComponent(started.reason)}`);
  redirect(started.redirectUrl);
}
