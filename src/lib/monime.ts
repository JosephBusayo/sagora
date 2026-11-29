import "server-only";

/**
 * The Monime API, as far as Sagora uses it: open a hosted checkout, read it back, and register
 * where Monime sends its notices. https://docs.monime.io
 *
 * Settings, all server-side (Vercel and .env.local, never the browser):
 *  - MONIME_ACCESS_TOKEN   `mon_test_…` in test mode, `mon_…` live
 *  - MONIME_SPACE_ID       `spc-…`
 *  - MONIME_WEBHOOK_SECRET a long random string Monime sends back with every notice
 *  - MONIME_TESTERS        while the token is a test one on the live site: the farmer emails,
 *                          comma-separated, who see "Pay now". Everyone else sees nothing new.
 *  - MONIME_API_URL        only for the automated tests, which talk to a stand-in Monime.
 */

const base = () => (process.env.MONIME_API_URL?.trim() || "https://api.monime.io").replace(/\/+$/, "");
const token = () => process.env.MONIME_ACCESS_TOKEN?.trim() ?? "";
const space = () => process.env.MONIME_SPACE_ID?.trim() ?? "";

export const monimeConfigured = () => Boolean(token() && space());
/** Test tokens move simulated money only. */
export const monimeTestMode = () => token().startsWith("mon_test_");

/**
 * Whether this farmer is offered online payment.
 *
 * With a live token, everyone. With a test token, nobody: Monime refuses to open a checkout at
 * all for one — "Test mode is not supported for this endpoint: '/v1/checkout-sessions'" — so the
 * button could only ever fail. Paying by transfer and having Sagora record it still works, which
 * is the path the whole system is built around anyway.
 *
 * The exception is the automated tests, which talk to a stand-in Monime that does support it.
 * MONIME_TESTERS then names who sees the button, as it did before.
 */
export function monimeOfferedTo(email: string): boolean {
  if (!monimeConfigured()) return false;
  if (!monimeTestMode()) return true;
  if (!process.env.MONIME_API_URL?.trim()) return false;
  if (process.env.SAGORA_ENV !== "production") return true;
  const testers = (process.env.MONIME_TESTERS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return testers.includes(email.toLowerCase());
}

export class MonimeError extends Error {
  constructor(public status: number, message: string) {
    super(`Monime ${status}: ${message}`);
  }
}

async function call<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown, idempotencyKey?: string): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token()}`,
    "Monime-Space-Id": space(),
    "Monime-Version": "caph.2025-08-23",
    Accept: "application/json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const res = await fetch(`${base()}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  const text = await res.text();
  let json: { result?: T; error?: { message?: string }; messages?: unknown[] } = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    // Not JSON: reported below with the status.
  }
  if (!res.ok) throw new MonimeError(res.status, json.error?.message ?? text.slice(0, 200));
  return json.result as T;
}

export type CheckoutSession = {
  id: string;
  status: "pending" | "completed" | "cancelled" | "expired";
  redirectUrl?: string | null;
  orderNumber?: string | null;
  reference?: string | null;
  metadata?: Record<string, string> | null;
};

/**
 * Which ways of paying the checkout offers.
 *
 * Cards are switched off. Card payment does not work for Sagora, and a checkout that opens on a
 * card form a farmer cannot complete is worse than one that never offers it: they get as far as
 * typing a card number before finding out. Mobile money is how people pay in Sierra Leone, and
 * with cards gone it is what the checkout opens on, with bank transfer beside it.
 *
 * Nothing else is restricted. Monime's own provider lists — m17 and m18 for mobile money,
 * slb001, slb004 and slb007 for banks — are left alone, so every network and bank Monime
 * supports stays available without Sagora having to keep that list up to date.
 *
 * Turn cards back on by deleting this, once they work.
 */
const PAYMENT_OPTIONS = { card: { disable: true } };

export function createCheckoutSession(input: {
  key: string; name: string; reference: string; itemName: string; amountMinor: number;
  successUrl: string; cancelUrl: string; metadata: Record<string, string>;
}): Promise<CheckoutSession> {
  return call<CheckoutSession>("POST", "/v1/checkout-sessions", {
    name: input.name,
    reference: input.reference,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl,
    lineItems: [{ type: "custom", name: input.itemName, price: { currency: "SLE", value: input.amountMinor }, quantity: 1 }],
    // Farmers' money lands in its own account rather than Sagora's Main one. Omitted when
    // unset, which Monime reads as Main — the behaviour before the account existed.
    ...(fundsAccount() ? { financialAccountId: fundsAccount() } : {}),
    paymentOptions: PAYMENT_OPTIONS,
    metadata: input.metadata,
  }, input.key);
}

export const getCheckoutSession = (id: string) => call<CheckoutSession>("GET", `/v1/checkout-sessions/${encodeURIComponent(id)}`);

type Webhook = { id: string; url: string; events: string[]; enabled: boolean };

/** The events Sagora listens for. */
export const WEBHOOK_EVENTS = ["checkout_session.completed", "checkout_session.cancelled", "checkout_session.expired"];

/**
 * Payout notices, asked for only once payouts are switched on.
 *
 * These names are a guess at Monime's, because its published reference does not list them. That
 * is deliberately survivable: the route treats any `payout.`-prefixed notice as nothing but a
 * nudge to read the payout back, and a release that never hears a notice is still settled by the
 * status read on the payments screen. Getting a name wrong here costs speed, never correctness.
 */
export const PAYOUT_EVENTS = ["payout.completed", "payout.failed"];

/**
 * Points Monime's notices at this site. Run again safely: an existing registration for the same
 * address is updated rather than doubled.
 */
export async function registerWebhook(url: string, secret: string): Promise<"created" | "updated"> {
  const existing = (await call<Webhook[]>("GET", "/v1/webhooks")) ?? [];
  const body = {
    name: "Sagora payments",
    url,
    apiRelease: "caph",
    events: [...WEBHOOK_EVENTS, ...(payoutsEnabled() ? PAYOUT_EVENTS : [])],
    enabled: true,
    headers: { "x-sagora-webhook-secret": secret },
    verificationMethod: { type: "HS256", secret },
  };
  const same = existing.find((w) => w.url === url);
  if (same) {
    await call("PATCH", `/v1/webhooks/${encodeURIComponent(same.id)}`, body);
    return "updated";
  }
  await call("POST", "/v1/webhooks", body, `sagora-webhook-${url}`.slice(0, 64));
  return "created";
}

/**
 * Where collected money is kept.
 *
 * Monime calls these Financial Accounts: "a logical wallet or ledger unit that holds and tracks
 * money", each with its own balance. Sagora uses one for farmers' money, separate from the Main
 * account its own income sits in, so that a farmer's deposit is never mixed with Sagora's float.
 *
 * Nothing about who owns what is decided here — the ledger in lib/ledger.ts already says that,
 * and `payable:<businessId>` has always meant "money Sagora owes this provider". This is the
 * practical half: keeping the balance that backs those debts in its own place, where it can be
 * counted against them. Counting it against them is the next piece of work,
 * not yet written: see the report.
 *
 * Unset means the Main account, which is how Sagora ran before this existed: still correct, just
 * not separated.
 */
export const fundsAccount = () => process.env.MONIME_FUNDS_ACCOUNT_ID?.trim() || null;

export type FinancialAccount = {
  id: string;
  name: string;
  currency: string;
  balance?: { available?: { currency: string; value: number } } | null;
};

export const getFinancialAccount = (id: string) =>
  call<FinancialAccount>("GET", `/v1/financial-accounts/${encodeURIComponent(id)}`);

/**
 * Whether Sagora may send a payout through Monime rather than by hand.
 *
 * Off unless MONIME_PAYOUTS is "on". Two reasons for a switch rather than simply doing it:
 * Monime wants a `providerId` code for the receiving bank or network that Sagora does not yet
 * hold, and it is not documented whether a test token can create a payout at all — checkout
 * sessions refuse one outright. Until both are settled, approving a release still means a person
 * making the transfer and recording the reference, which has always worked.
 */
export const payoutsEnabled = () => process.env.MONIME_PAYOUTS?.trim().toLowerCase() === "on";

export type PayoutStatus = "pending" | "processing" | "completed" | "failed";

export type Payout = {
  id: string;
  status: PayoutStatus;
  amount?: { currency: string; value: number } | null;
  destination?: { type: string; transactionReference?: string | null } | null;
  failureDetail?: { code?: string; message?: string | null } | null;
};

/** Where a payout is going. Monime's own shape, which is why the codes are not Sagora's words. */
export type PayoutDestination =
  | { type: "momo"; providerId: string; phoneNumber: string }
  | { type: "bank"; providerId: string; accountNumber: string };

/**
 * Sends money out of a financial account.
 *
 * The idempotency key is the release id, so a retry after a timeout cannot pay a provider twice:
 * Monime returns the payout it already made. That matters more here than anywhere else in the
 * system, because a duplicate is somebody else's money gone.
 */
export function createPayout(input: {
  key: string; amountMinor: number; destination: PayoutDestination; metadata: Record<string, string>;
}): Promise<Payout> {
  const source = fundsAccount();
  return call<Payout>("POST", "/v1/payouts", {
    amount: { currency: "SLE", value: input.amountMinor },
    destination: input.destination,
    ...(source ? { source: { financialAccountId: source } } : {}),
    metadata: input.metadata,
  }, input.key);
}

export const getPayout = (id: string) => call<Payout>("GET", `/v1/payouts/${encodeURIComponent(id)}`);
