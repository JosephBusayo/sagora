import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

// Read when asked, not when built, so it always names the address the site is actually on.
export const dynamic = "force-dynamic";

/** The pages worth finding from a search. Everything else needs a sign-in. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  const at = (path: string, changeFrequency: "weekly" | "monthly" | "yearly", priority: number) =>
    ({ url: `${base}${path}`, lastModified: new Date("2026-12-08"), changeFrequency, priority });
  return [
    at("/", "weekly", 1),
    at("/request", "monthly", 0.9),
    at("/provider/sign-up", "monthly", 0.8),
    at("/privacy-policy", "yearly", 0.2),
    at("/terms", "yearly", 0.2),
  ];
}
