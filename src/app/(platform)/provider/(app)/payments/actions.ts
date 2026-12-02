"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireWorkspace } from "@/lib/guard";
import { requireProvider } from "@/lib/session";
import { getBusinessForUser } from "@/lib/business";
import { normaliseSierraLeonePhone } from "@/lib/phone";
import { requestPayout, setDestination, isNetwork } from "@/lib/settlement";
import { checkVerificationCode, requiresVerification, sendVerificationCode } from "@/lib/monime-verify";
import type { FormState } from "@/app/(platform)/provider/actions";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

export async function saveDestination(_prev: FormState, fd: FormData): Promise<FormState> {
  const { user, business, permission } = await requireWorkspace();
  if (permission !== "full_access") return { error: "You do not have permission to change where money goes." };
  const state = await saveFor(business.id, user.id, fd);
  if (!state.fieldErrors && !state.error && state.values?.awaitingCode !== "1" && !str(fd, "resetCode")) {
    revalidatePath("/provider/payments");
    return { notice: "Saved. Any payout waiting to be sent has gone back for approval." };
  }
  return state;
}

/**
 * The same account, asked for while a provider is still applying (Joseph, 2 Dec 2026). Only the
 * owner of a business still being filled in; once it is approved, the Payments page changes it.
 */
export async function saveSetupDestination(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await requireProvider();
  const own = await getBusinessForUser(user.id);
  if (!own || !(own.status === "draft" || own.status === "changes_requested")) redirect("/provider/setup");
  const state = await saveFor(own.id, user.id, fd);
  if (!state.fieldErrors && !state.error && state.values?.awaitingCode !== "1" && !str(fd, "resetCode")) {
    revalidatePath("/provider/setup");
    redirect("/provider/setup?payout=saved");
  }
  return state;
}

/** Checks and saves a payout account for a business, asking for a code to a mobile money number. */
async function saveFor(businessId: string, userId: string, fd: FormData): Promise<FormState> {
  const business = { id: businessId };
  const user = { id: userId };

  const method = str(fd, "method");
  const accountName = str(fd, "accountName");
  const bank = str(fd, "bank");
  const raw = str(fd, "accountRef");
  const network = str(fd, "network");
  const code = str(fd, "code") || str(fd, "codeFallback");
  const values = { method, accountName, accountRef: raw, bank, network };

  // "Use a different number", from the code step: drop back to plain fields with nothing sent yet.
  if (str(fd, "resetCode")) return { values };

  const fieldErrors: Record<string, string> = {};
  if (accountName.length < 2) fieldErrors.accountName = "Enter the name on the account";

  // A mobile money destination is a phone number, so it gets the same check as every other.
  let accountRef = raw;
  if (method === "mobile_money") {
    const phone = normaliseSierraLeonePhone(raw);
    if (!phone) fieldErrors.accountRef = "Enter a valid Sierra Leone number, for example 76 123 456";
    else accountRef = phone;
  } else if (raw.length < 4) {
    fieldErrors.accountRef = "Enter the account number";
  }
  if (method === "bank" && bank.length < 2) fieldErrors.bank = "Enter the bank name";
  // Monime addresses a wallet by network, not by the number alone, so it has to be asked for.
  if (method === "mobile_money" && !isNetwork(network)) fieldErrors.network = "Choose the network this number is on";
  if (Object.keys(fieldErrors).length) return { fieldErrors, values };

  // WAITING-ON #2 (7 Nov): the design asks for a code to the Monime number before it is saved.
  // Inert — skipped entirely — until an SMS provider is configured (lib/sms.ts).
  if (requiresVerification(method)) {
    if (!code) {
      await sendVerificationCode(business.id, accountRef);
      return { values: { ...values, awaitingCode: "1" }, notice: `We sent a code to ${accountRef}. Enter it below to confirm this number.` };
    }
    const check = await checkVerificationCode(business.id, accountRef, code);
    if (!check.ok) return { fieldErrors: { code: check.reason }, values: { ...values, awaitingCode: "1" } };
  }

  const result = await setDestination(business.id, user.id, { method, accountName, accountRef, bank, network });
  if (!result.ok) return { error: result.reason, values };
  return {};
}

export async function requestPayoutAction() {
  const { user, business, permission } = await requireWorkspace();
  if (permission !== "full_access") redirect("/provider/payments");
  const result = await requestPayout(business.id, user.id);
  redirect(result.ok ? `/provider/payments?submitted=${result.value}` : `/provider/payments?error=${encodeURIComponent(result.reason)}`);
}
