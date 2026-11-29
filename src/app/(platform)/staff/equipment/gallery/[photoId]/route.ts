import { requireStaff } from "@/lib/session";
import { galleryPhotoForStaff } from "@/lib/equipment";

/** The second photo of a machine, for a reviewer. See the cover route beside this one. */
export async function GET(_req: Request, { params }: { params: Promise<{ photoId: string }> }) {
  await requireStaff();
  const photo = await galleryPhotoForStaff((await params).photoId);
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(Buffer.from(photo.data, "base64")), {
    headers: { "Content-Type": photo.mime, "Cache-Control": "private, no-store" },
  });
}
