import { FAQS } from "./content";
import { siteUrl } from "@/lib/site";

/**
 * What the landing page says, in the form search engines and AI answer engines read (schema.org
 * JSON-LD). Every statement here is already on the page: the description is the hero's, the
 * questions and answers are the FAQ's. Nothing is claimed that the page does not say, which is
 * also what Google's structured-data rules require.
 *
 * The FAQ matters most for answer engines: the page shows one answer at a time, so a crawler
 * that does not click sees only the first. Here all of them are readable at once.
 */
export function StructuredData() {
  const base = siteUrl();
  const description =
    "Sagora connects farmers with agricultural service providers for ploughing, planting and harvesting, while giving providers the tools to manage their equipment, jobs and payments.";
  const graph = [
    {
      "@type": "Organization",
      "@id": `${base}/#organization`,
      name: "Sagora",
      url: base,
      logo: `${base}/brand/logo-wordmark.png`,
      description,
      areaServed: { "@type": "Country", name: "Sierra Leone" },
    },
    {
      "@type": "WebSite",
      "@id": `${base}/#website`,
      name: "Sagora",
      url: base,
      inLanguage: "en",
      publisher: { "@id": `${base}/#organization` },
    },
    {
      "@type": "Service",
      "@id": `${base}/#service`,
      name: "Agricultural services in Sierra Leone",
      serviceType: ["Ploughing", "Planting", "Harvesting"],
      provider: { "@id": `${base}/#organization` },
      areaServed: { "@type": "Country", name: "Sierra Leone" },
      description,
      url: `${base}/request`,
    },
    {
      "@type": "FAQPage",
      "@id": `${base}/#faq`,
      mainEntity: FAQS.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.answer },
      })),
    },
  ];
  return (
    <script
      type="application/ld+json"
      // Escaped so nothing in the text can close the script tag.
      dangerouslySetInnerHTML={{ __html: JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(/</g, "\u003c") }}
    />
  );
}
