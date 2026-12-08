import { cookies, headers } from "next/headers";
import { auth } from "@/lib/auth";
import { CONSENT_COOKIE, VISITOR_COOKIE, finishView, recordView } from "@/lib/analytics";

/**
 * Screens visited, for the admin Analytics screen. Stores nothing at all unless this visitor
 * accepted analytics cookies: the consent is read here, on the server, as well as in the browser,
 * so a page that posted here regardless would still record nothing.
 *
 * Two shapes: `{ path }` when a screen opens, answered with the view's id; `{ id, seconds }` when
 * it is left, sent with sendBeacon so it survives the tab closing.
 */
export async function POST(req: Request) {
  const jar = await cookies();
  const visitor = jar.get(VISITOR_COOKIE)?.value ?? "";
  if (jar.get(CONSENT_COOKIE)?.value !== "accepted" || !/^[A-Za-z0-9-]{8,64}$/.test(visitor)) {
    return new Response(null, { status: 204 });
  }
  let body: { path?: unknown; id?: unknown; seconds?: unknown };
  try {
    body = JSON.parse(await req.text());
  } catch {
    return new Response(null, { status: 400 });
  }
  if (typeof body.id === "string" && typeof body.seconds === "number") {
    await finishView(body.id, visitor, body.seconds);
    return new Response(null, { status: 204 });
  }
  if (typeof body.path !== "string" || !body.path.startsWith("/") || body.path.startsWith("/api/")) {
    return new Response(null, { status: 400 });
  }
  const h = await headers();
  const session = await auth.api.getSession({ headers: h }).catch(() => null);
  const user = session?.user as { id: string; role?: string | null } | undefined;
  const id = await recordView({
    visitorId: visitor, userId: user?.id ?? null, role: user ? user.role ?? "provider" : null,
    path: body.path, userAgent: h.get("user-agent"),
  });
  return Response.json({ id });
}
