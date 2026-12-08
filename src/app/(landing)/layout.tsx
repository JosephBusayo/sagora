import { Consent } from "@/components/consent/Consent";
import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { siteUrl } from "@/lib/site";
import "./landing.css";

// The landing page has its own root layout: it is drawn at full size with its own styles,
// while the app is drawn at 75% on desktop. Moving between them is a normal page load.
const TITLE = "Sagora — Agricultural services in Sierra Leone";
const DESCRIPTION =
  "Sagora connects farmers with agricultural service providers for ploughing, planting and harvesting, while giving providers the tools to manage their equipment, jobs and payments.";

// The same title and description, also given to link previews (WhatsApp, Facebook, X) and with
// the canonical address, so search engines count every copy of the page as one.
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: TITLE,
  description: DESCRIPTION,
  applicationName: "Sagora",
  alternates: { canonical: "/" },
  openGraph: {
    type: "website", url: "/", siteName: "Sagora", title: TITLE, description: DESCRIPTION, locale: "en_GB",
    images: [{ url: "/img/hero-tl.webp", alt: "Sagora" }],
  },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: ["/img/hero-tl.webp"] },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f7f8f2" };

export default function LandingLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={GeistSans.variable}>
      <body>
        {children}
        <Consent />
      </body>
    </html>
  );
}
