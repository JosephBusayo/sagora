import "server-only";
import { redirect } from "next/navigation";
import { ensureBusiness, getBusinessForUser, type Business } from "./business";
import { endSessions, ensureOwner, membershipFor, removedFrom } from "./team";
import { requireProvider } from "./session";

export type Workspace = {
  user: { id: string; name: string; email: string; phone?: string | null; businessName?: string | null };
  business: Business;
  role: string;
  permission: string;
};

/**
 * Everything inside the provider workspace goes through here: a verified account,
 * a business that Sagora has approved, and a membership that says which business.
 * An unapproved provider is sent back to setup, never into the workspace.
 */
/**
 * The workspace, or — for registering a machine only — a business still being set up.
 *
 * {@link requireWorkspace} sends an unapproved provider back to setup, which is right for every
 * screen in the app. It is wrong for one thing: Part 5 requires a provider to register at least
 * one machine *before* their application can be reviewed, and that machine has to be saveable
 * while the business is still a draft. Routed through the ordinary guard, Add machine on the
 * setup screen redirected instead of saving, so the step appeared to work and silently did
 * nothing.
 *
 * What it widens is small and deliberate: the **owner** of their own business, while it is a
 * draft or has been sent back for changes, may add a machine to it. Nothing else changes.
 * Teammates still go through the normal guard, as does every other equipment action, and a
 * machine saved this way is `review = 'pending'` like any other — `unavailableReason` keeps it
 * off a farmer's work until Sagora has approved it.
 */
export async function requireBusinessForMachines(): Promise<Workspace> {
  const user = await requireProvider();
  const own = await getBusinessForUser(user.id);
  if (own && (own.status === "draft" || own.status === "changes_requested")) {
    return { user, business: own, role: "owner", permission: "full_access" };
  }
  return requireWorkspace();
}

export async function requireWorkspace(): Promise<Workspace> {
  const user = await requireProvider();

  // A teammate who accepted an invite belongs to someone else's business.
  const member = await membershipFor(user.id);
  if (member) {
    const { db } = await import("./db");
    const row = await db.get("SELECT * FROM provider_business WHERE id = ?", member.businessId) as { user_id: string } | undefined;
    if (row) {
      const owned = (await getBusinessForUser(row.user_id))!;
      if (owned.status !== "approved") redirect("/provider/setup");
      return { user, business: owned, role: member.role, permission: member.permission };
    }
  }

  // Someone removed from a team, with no business of their own, is not handed a fresh one.
  if (!(await getBusinessForUser(user.id)) && (await removedFrom(user.id))) {
    await endSessions(user.id);
    redirect("/provider/sign-in?removed=1");
  }

  const business = await ensureBusiness(user);
  if (business.status !== "approved") redirect("/provider/setup");
  await ensureOwner(business.id, user);
  return { user, business, role: "owner", permission: "full_access" };
}
