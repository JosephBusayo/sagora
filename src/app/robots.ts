import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

// Read when asked, not when built, so it always names the address the site is actually on.
export const dynamic = "force-dynamic";

/**
 * What search engines and AI crawlers may read. The public pages, yes; every signed-in workspace,
 * the staff screens, the API and personal links (tracking codes, invitations, payment pages), no.
 * Disallowing is not security: those pages already need a sign-in or a secret. It only keeps
 * crawlers from wasting their visit on sign-in redirects.
 */
export default function robots(): MetadataRoute.Robots {
  const base = siteUrl();
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/request", "/provider/sign-up", "/privacy-policy", "/terms", "/llms.txt"],
      disallow: ["/api/", "/staff/", "/farmer/", "/provider/", "/p/", "/request/track", "/request/find"],
    },
    sitemap: `${base}/sitemap.xml`,
  };
}
