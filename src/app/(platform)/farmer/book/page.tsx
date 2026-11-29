import { ModalShell } from "@/components/app/ModalShell";
import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { OPERATING_DISTRICTS, SERVICES, getApprovedBusiness } from "@/lib/business";
import { requireFarmer } from "@/lib/session";
import { Shell } from "@/components/app/Shell";
import { FarmerHome } from "@/components/app/FarmerHome";
import { RequestEntry } from "@/components/requests/RequestEntry";
import { voiceIntakeConfigured } from "@/lib/voice-intake";
import { getById, listForFarmer } from "@/lib/requests";
import { unreadCount } from "@/lib/notifications";
import { asTyped } from "@/lib/land-size";

export const metadata: Metadata = { title: "Book a service" };
export const dynamic = "force-dynamic";
/** The voice note is transcribed by a server action posted to this route; Gemini takes up to 45
 * seconds, so this caps the request a little above that rather than letting a stalled call run on. */
export const maxDuration = 60;

export default async function Page({ searchParams }: { searchParams: Promise<{ service?: string; again?: string; provider?: string }> }) {
  const farmer = await requireFarmer();
  const { service: asked = "", again, provider } = await searchParams;
  const service = SERVICES.some((s) => s.id === asked) ? asked : "";

  const chosen = provider ? await getApprovedBusiness(provider) : null;
  const direct = chosen ? { id: chosen.id, name: chosen.name } : undefined;

  // "Book again" starts from the finished request. Dates are left out: they have passed.
  const past = again ? await getById(again) : null;
  const previous = past && past.farmerId === farmer.id ? {
    service: past.service, ...asTyped(past.acres), landAccess: past.landAccess, landCondition: past.landCondition,
    landClearance: past.landClearance, crop: past.crop, notes: past.notes, district: past.district, village: past.village,
  } : undefined;

  return (
    <Shell
      crumb={{ label: "Book a service", icon: "plus" }}
      user={{ name: farmer.name }}
      audience="farmer"
      unread={await unreadCount(farmer)}
    >
      <FarmerHome name={farmer.name} requests={(await listForFarmer(farmer.id)).slice(0, 3)} />
      {/* Rendered by the server over Home, so it opens with JavaScript off.
          Both ways in, as a farmer without an account already had (Joseph, 29 Nov 2026): say it
          in a voice note, or fill the form. The account is the only difference — a signed-in
          farmer is not asked for their name and number, and the request lands with their others
          instead of behind a tracking code. Embedded, so the choice sits inside this window
          rather than opening a second one inside it. */}
      <ModalShell closeHref="/farmer/home" label="Book a service" className="modal--book">
        <RequestEntry
          services={SERVICES}
          districts={OPERATING_DISTRICTS}
          service={previous?.service ?? service}
          initial={previous}
          direct={direct}
          submissionKey={randomUUID()}
          guest={false}
          cancelHref="/farmer/home"
          voiceEnabled={voiceIntakeConfigured()}
          embedded
        />
      </ModalShell>
    </Shell>
  );
}
