"use server";

import { redirect } from "next/navigation";
import { confirmDelivery, confirmStarted, raiseConcern } from "@/lib/jobs";
import { changeLandSize } from "@/lib/quotes";
import { landSize, landUnit, toAcres } from "@/lib/land-size";
import { notifyStaff } from "@/lib/staff";
import { requesterFor } from "@/lib/requester";
import { notify } from "@/lib/outbox";
import { db } from "@/lib/db";

const str = (fd: FormData, k: string) => (typeof fd.get(k) === "string" ? String(fd.get(k)).trim() : "");

async function providerEmail(requestId: string) {
  return (await db.get(`SELECT b.email AS email, r.reference AS reference FROM job j
       JOIN provider_business b ON b.id = j.business_id
       JOIN service_request r ON r.id = j.request_id WHERE j.request_id = ?`, requestId)) as { email: string; reference: string } | undefined;
}

export async function confirmDeliveryAction(fd: FormData) {
  const requestId = str(fd, "requestId");
  const who = await requesterFor(requestId);
  const result = await confirmDelivery(who.actor, requestId);
  if (!result.ok) redirect(`${who.page}?error=${encodeURIComponent(result.reason)}`);

  const row = await providerEmail(requestId);
  if (row?.email) {
    await notify({
      kind: "job.confirmed",
      dedupeKey: `job.confirmed:${requestId}`,
      to: row.email,
      subject: `${row.reference} confirmed by the farmer`,
      text: `The farmer has confirmed the work on ${row.reference}. Settlement is arranged separately.`,
    });
  }
  redirect(`${who.page}?confirmed=1`);
}

export async function raiseConcernAction(fd: FormData) {
  const requestId = str(fd, "requestId");
  const who = await requesterFor(requestId);
  const result = await raiseConcern(who.actor, requestId, str(fd, "concern"));
  if (!result.ok) redirect(`${who.page}?error=${encodeURIComponent(result.reason)}`);

  const row = await providerEmail(requestId);
  if (row?.email) {
    await notify({
      kind: "job.concern",
      dedupeKey: `job.concern:${requestId}`,
      to: row.email,
      subject: `A concern was raised on ${row.reference}`,
      text: `The farmer has raised a concern about the work on ${row.reference}:\n\n${str(fd, "concern")}\n\nSagora will follow up.`,
    });
  }
  redirect(`${who.page}?concern=1`);
}

/** The farmer says the provider has started work on the day (Joseph, 11 Dec 2026). */
export async function confirmStartedAction(fd: FormData) {
  const requestId = str(fd, "requestId");
  const who = await requesterFor(requestId);
  const result = await confirmStarted(who.actor, requestId);
  if (!result.ok) redirect(`${who.page}?error=${encodeURIComponent(result.reason)}`);
  redirect(`${who.page}?started=1`);
}

/**
 * A new land size before payment triggers a new quote (Joseph, 11 Dec 2026). The providers who had
 * priced it are asked to price it again, and Sagora's staff are told.
 */
export async function changeLandSizeAction(fd: FormData) {
  const requestId = str(fd, "requestId");
  const who = await requesterFor(requestId);
  const size = Number(str(fd, "acres"));
  const result = await changeLandSize(who.actor, requestId, Number.isFinite(size) ? toAcres(size, landUnit(str(fd, "unit"))) : NaN);
  if (!result.ok) redirect(`${who.page}?error=${encodeURIComponent(result.reason)}`);

  const change = `from ${landSize(result.before)} to ${landSize(result.after)}`;
  for (const businessId of result.providers) {
    const b = await db.get("SELECT email FROM provider_business WHERE id=?", businessId) as { email: string } | undefined;
    if (!b?.email) continue;
    await notify({
      kind: "request.land_changed",
      dedupeKey: `request.land_changed:${requestId}:${result.after}:${businessId}`,
      to: b.email,
      subject: `The land size changed on ${result.reference}. Send a new quote`,
      text: `The farmer changed the land size on ${result.reference} ${change}. Your earlier quote is closed and its ` +
        `equipment is no longer held. Open the request on Sagora and send a new quote.`,
    });
  }
  await notifyStaff("request.land_changed", `request.land_changed:${requestId}:${result.after}`,
    `${result.reference}: land size changed, new quote needed`,
    `The farmer changed the land size on ${result.reference} ${change} before paying. ` +
      `${result.providers.length ? "The providers who had quoted have been asked for a new quote." : "No provider had quoted yet."}`);
  redirect(`${who.page}?land=1`);
}
