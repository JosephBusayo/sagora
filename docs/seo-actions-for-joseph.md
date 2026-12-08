# Search (SEO) and AI answers (AEO): what is built, and what only Joseph can do

8 December 2026. The goal is for Sagora to come up when people search for agricultural services, farm
machinery, tractor hire, ploughing or agri-tech in Sierra Leone and West Africa, and for "Sagora" to
find the right site. Search engines and AI assistants (ChatGPT, Gemini, Copilot, Perplexity) also
need to be able to give a correct answer about Sagora.

No code can make Google rank a site. The code makes Sagora easy to read and to trust. The rest is
accounts, the domain and links from other sites, and only Joseph can set those up.

## What the code now does

| What | Where | Why |
|---|---|---|
| `robots.txt` | `src/app/robots.ts` | Lets crawlers read the public pages and the provider sign-up page. Keeps them out of the signed-in workspaces, staff screens, API and personal links, and points them to the sitemap. |
| `sitemap.xml` | `src/app/sitemap.ts` | Lists the five public pages: home, make a request, provider sign-up, privacy, terms. |
| Structured data (JSON-LD) | `src/components/landing/StructuredData.tsx` | Tells Google and AI engines, in their own format, that Sagora is an organisation offering ploughing, planting and harvesting in Sierra Leone. Also includes the six FAQ questions with their answers. The page shows one FAQ answer at a time, so before this, a crawler that doesn't click saw only one. |
| Link previews and canonical address | `src/app/(landing)/layout.tsx` | Gives a title, description and picture when the link is shared on WhatsApp, Facebook or X. Also tells search engines which address is the real one. |
| Page descriptions | `/request` and `/provider/sign-up` | The short text shown under the link in search results. It is taken from the page's own wording. |
| `llms.txt` | `public/llms.txt` | A plain summary of Sagora for AI assistants, written only from what the site already says. |

Nothing on screen changed. Every description uses wording the design already has.

## What Joseph needs to do, in order

### 1. Settle the real domain (before anything else)

Search engines index whatever address they find first. They also treat `sagora-xxxx.vercel.app` and
a real domain as two different sites.

- Choose the permanent domain (for example `sagora.sl` or `sagora.com`) and add it in Vercel.
- In Vercel, set `BETTER_AUTH_URL` to that domain, starting with `https://`. The sitemap, robots
  file, canonical links and structured data all take the address from it. Sign-in already depends on
  it, so it has to be right in any case.
- Redirect the `vercel.app` address and any `www.` version to the one domain. Vercel has a
  "Redirect to" setting on each domain.

### 2. Google Search Console (about 15 minutes, free)

1. Go to <https://search.google.com/search-console> and sign in with the Google account Sagora
   should own. Use a company account, not a personal one.
2. Click **Add property**, then choose **Domain** and enter the domain.
3. Google shows a TXT record. Add it at the domain registrar's DNS settings, then click **Verify**.
   DNS can take up to a day.
4. Under **Sitemaps**, submit `sitemap.xml`.
5. Under **URL inspection**, enter the home page address and click **Request indexing**. Do the same
   for `/request` and `/provider/sign-up`.
6. A week later, check **Pages** (which pages are indexed and why others aren't) and **Performance**
   (the searches Sagora already shows up for).

### 3. Bing Webmaster Tools (5 minutes, free)

Bing's index feeds Microsoft Copilot and is one of the sources ChatGPT search uses.

- Go to <https://www.bing.com/webmasters>, sign in, and choose **Import from Google Search Console**.
  That copies the site and the sitemap across.

### 4. Google Business Profile (free; verification can take days)

This is what puts Sagora on Google Maps, and in the panel beside branded searches for "Sagora".

- Go to <https://business.google.com>, create a profile for Sagora, and choose the closest category
  (for example "Agricultural service").
- Add the office address in Sierra Leone, the WhatsApp number, opening hours and the website.
- Google verifies the profile by post, phone or video. Joseph has to do this step himself.

### 5. Links from other sites (the biggest factor after the content itself)

Google trusts a site when sites it already trusts link to it. In rough order of value:

- Partners and backers: the Ministry of Agriculture and Food Security, FAO Sierra Leone, IFAD and WFP
  projects, NGOs working with farmers, banks and mobile-money partners.
- Farmer cooperatives and associations, and agricultural colleges (Njala University).
- Sierra Leone and West African news sites. A launch story with a link is worth more than many
  directory listings.
- Start-up and agri-tech lists: Disrupt Africa, TechCabal, AgFunder, Crunchbase, and the West African
  innovation hubs.
- Sagora's own social pages (Facebook, LinkedIn, Instagram, YouTube), each linking to the site.
  **Send the links once they exist.** They go into the structured data as `sameAs`, which helps
  Google connect them to the site.

### 6. Content that would help, which needs the designer

Searches like "tractor hire Bo" or "rice harvesting service Kenema" are matched by pages about those
things. The site has one landing page. Pages that would bring in searches:

- one page per service (ploughing, planting, harvesting): what it is, what it costs to book, which
  machines do it;
- one page per district Sagora covers;
- a short "How Sagora works" page for providers, about getting farm machinery work;
- the same pages in Krio, if that's how farmers search.

The design is the source of truth for screen text, so these are for Joseph and the designer to
decide. Once they're designed, the code side is quick: each new page goes into the sitemap.

### 7. Check it worked (5 minutes, after the push)

- <https://search.google.com/test/rich-results>: enter the home page. It should find Organization and
  FAQ data with no errors.
- <https://pagespeed.web.dev>: enter the home page and check the **Mobile** score. Most visitors in
  Sierra Leone are on phones, often on slow data.
- Open `https://<domain>/robots.txt` and `https://<domain>/sitemap.xml`. Both should list the real
  domain, not localhost or vercel.app.

## What to expect

- Searches for "Sagora" should find the site within days of steps 1 to 3.
- General searches ("tractor hire Sierra Leone") take weeks to months, and depend mostly on step 5.
- AI assistants pick up new sites more slowly than Google. Links from news and partner sites help
  most here too.

## Nothing here was done on Joseph's behalf

No accounts were created, no domain or DNS changes were made, and nothing was submitted anywhere.
Every step above needs Joseph's own accounts.
