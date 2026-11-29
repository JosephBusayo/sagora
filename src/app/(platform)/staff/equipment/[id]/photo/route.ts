import { requireStaff } from "@/lib/session";
import { photoForStaff } from "@/lib/equipment";

/**
 * One machine's cover photo, for somebody at Sagora reviewing it.
 *
 * Every other route to a machine photo is scoped to the provider who owns it, and that is the
 * right default. A reviewer is not in anybody's workspace, so this one is guarded by being staff
 * instead — which is the whole of the permission: knowing the address is not enough, and a
 * signed-out stranger gets nothing.
 *
 * No long cache: a provider who replaces the photo on a rejected machine and sends it back must
 * not have the old one looked at.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireStaff();
  const photo = await photoForStaff((await params).id);
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(Buffer.from(photo.data, "base64")), {
    headers: { "Content-Type": photo.mime, "Cache-Control": "private, no-store" },
  });
}
