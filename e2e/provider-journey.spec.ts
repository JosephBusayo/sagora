import { expect, test, type Page } from "@playwright/test";
import { confirmChecks } from "./checks";
import { testGet, testRun } from "./testdb";
import fs from "node:fs";
import path from "node:path";

/**
 * A brand-new provider, all the way from sign-up to an approved workspace, on a phone.
 *
 * Written for the December 2026 sign-up sweep: every other provider spec had drifted from the
 * two-step setup screen, so this one walks the screens as they are now, at 390 px, and the staff
 * sign-in that approves it at 320 px. Each step is a thing a real provider has to get through.
 */
const OUTBOX = path.join(process.cwd(), "data", "dev-outbox.jsonl");
const SHOTS = path.join(process.cwd(), "e2e", "screens", "journey");
fs.mkdirSync(SHOTS, { recursive: true });
const run = Date.now();
const P = { business: "Kamara Harvest Services", phone: "078 444 555", email: `kamara.${run}@example.com`, password: "harvest-season-26" };
const S = { business: "Sagora Reviewer", phone: "079 444 555", email: `reviewer.${run}@example.com`, password: "reviewer-2026-x" };

type Mail = { to: string; subject: string; text: string };
const mailsTo = (email: string): Mail[] =>
  fs.existsSync(OUTBOX)
    ? fs.readFileSync(OUTBOX, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Mail).filter((m) => m.to === email)
    : [];

/** The newest code mailed to that address, and how many digits it has. */
async function latestCode(email: string, after = 0): Promise<string> {
  for (let i = 0; i < 80; i++) {
    const m = mailsTo(email);
    if (m.length > after) return m[m.length - 1].text.match(/\b(\d{4,8})\b/)![1];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no email for ${email}`);
}

/** Types a code the way a phone user does: one tap on the first box, then the digits. */
async function typeCode(page: Page, email: string, leaving: RegExp, before: number) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = await latestCode(email, before);
    expect(code).toHaveLength(6);
    // As many boxes as digits: the mobile bug was seven boxes for a six-digit code.
    await expect(page.getByLabel(/^Digit \d of \d$/)).toHaveCount(6);
    await page.getByLabel("Digit 1 of 6").click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type(code);
    try {
      await page.waitForURL((u) => !leaving.test(u.pathname), { timeout: 6000 });
      return;
    } catch {
      await page.waitForTimeout(400);
    }
  }
  throw new Error(`code never accepted for ${email}`);
}

async function signUp(page: Page, u: typeof P) {
  await page.goto("/provider/sign-up");
  await page.getByLabel("Business name", { exact: true }).fill(u.business);
  await page.getByLabel("Your phone number", { exact: true }).fill(u.phone);
  await page.getByLabel("Email", { exact: true }).fill(u.email);
  await page.getByLabel("Password", { exact: true }).fill(u.password);
  const before = mailsTo(u.email).length;
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/verify-email$/);
  await typeCode(page, u.email, /verify-email/, before);
}

/** Nothing on the page may be wider than the phone. */
async function fitsWidth(page: Page) {
  const { over, culprits } = await page.evaluate(() => {
    const w = window.innerWidth;
    const culprits = [...document.querySelectorAll("body *")]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > w + 1; })
      .slice(0, 6)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} → ${Math.round(el.getBoundingClientRect().right)}`);
    return { over: document.documentElement.scrollWidth - w, culprits };
  });
  expect(over, `page scrolls sideways: ${culprits.join(", ")}`).toBeLessThanOrEqual(1);
}

test.describe.configure({ mode: "serial" });
test.use({ viewport: { width: 390, height: 844 } });
test.beforeEach(async ({ page }) => { await confirmChecks(page); });

test("a new provider gets from sign-up to submitted on a phone", async ({ page }) => {
  await signUp(page, P);
  await expect(page).toHaveURL(/\/provider\/setup$/);
  await expect(page.getByRole("heading", { name: "About your business" })).toBeVisible();
  await fitsWidth(page);
  await page.screenshot({ path: `${SHOTS}/1-setup-step1.png`, fullPage: true });

  // Step one cannot be skipped past without the business type.
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Choose what kind of business this is.")).toBeVisible();

  await page.locator("select[name=businessType]").selectOption("individual");
  await page.locator("[name=authorisedName]").fill("Fatmata Kamara");
  await page.locator("[name=authorisedRole]").fill("Owner");
  await page.locator("select[name=district]").selectOption("Bombali");
  await page.locator("[name=town]").fill("Makeni");
  await page.locator("[name=officeAddress]").fill("12 Azzolini Highway");
  await page.locator(".doc-slot").filter({ hasText: "Business registration" }).locator("input[type=file]").setInputFiles({
    name: "registration.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"),
  });
  await expect(page.getByRole("link", { name: "registration.pdf" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "What you do" })).toBeVisible();
  await fitsWidth(page);

  // A machine, through the three steps of Add machine.
  await page.locator(".setup__machines").getByRole("button", { name: "Add machine" }).click();
  const modal = page.getByRole("dialog", { name: "Add machine" });
  await expect(modal).toBeVisible();
  await modal.getByLabel("What machine is it?", { exact: true }).selectOption("harvester");
  const type = modal.getByLabel("Which type?");
  const first = await type.locator("option").nth(1).getAttribute("value");
  await type.selectOption(first!);
  await modal.getByLabel("Brand", { exact: true }).fill("Kubota");
  await modal.getByLabel("Model", { exact: true }).fill("DC-70");
  await modal.locator("[name=identifier]").fill(`KB-${run}`);
  await modal.getByLabel("Do you own it or lease it?", { exact: true }).selectOption("owned");
  await page.screenshot({ path: `${SHOTS}/2-add-machine.png` });
  await modal.getByRole("button", { name: "Continue" }).click();
  await modal.getByLabel("Harvesting", { exact: true }).check();
  // Leaving out a required specification is caught here, not after the photos.
  await modal.getByRole("button", { name: "Continue" }).click();
  await expect(modal.getByRole("alert")).toContainText("without it this machine cannot be put on a job");
  await modal.getByLabel(/^Horsepower/).fill("70");
  await modal.getByLabel(/^Header or cutting width/).fill("3");
  await modal.getByRole("button", { name: "Continue" }).click();
  await modal.getByRole("button", { name: "Add machine" }).click();
  await expect(modal).toHaveCount(0, { timeout: 10000 });
  await expect(page.locator(".setup__machines").first()).toContainText("Kubota");

  // Back where it was: step two, not step one.
  await expect(page.getByRole("heading", { name: "What you do" })).toBeVisible();
  await page.locator("input[name=operatingDistricts][value=Bombali]").check();
  await page.locator("input[name=services][value=harvesting]").check();
  await page.locator("select[name=pricingBasis]").selectOption("per_acre");
  await page.locator("[name=includedCosts]").fill("Operator and fuel");
  await page.locator("[name=depositTerms]").fill("No deposit");
  await page.locator("[name=cancellationTerms]").fill("Full refund up to 2 days before");

  // The payout account opens over the page. What was typed must still be there afterwards.
  await page.locator("#payout").getByRole("link", { name: "Add payout account" }).click();
  const pay = page.getByRole("dialog");
  await pay.getByText("Bank account", { exact: true }).click();
  await pay.getByRole("button", { name: "Continue" }).click();
  await pay.getByLabel("Bank name", { exact: true }).selectOption("Rokel Commercial Bank");
  await pay.getByLabel("Account number", { exact: true }).fill("0012345678");
  await pay.getByRole("button", { name: "Save payout account" }).click();
  await expect(page.getByText("Payout account saved.")).toBeVisible();
  await expect(page.locator("#payout")).toContainText("Rokel");
  await page.screenshot({ path: `${SHOTS}/3-after-payout.png`, fullPage: true });

  await expect(page.getByRole("heading", { name: "What you do" })).toBeVisible();
  await expect(page.locator("[name=includedCosts]")).toHaveValue("Operator and fuel");
  await expect(page.locator("input[name=services][value=harvesting]")).toBeChecked();

  await page.getByRole("button", { name: "Submit for review" }).click();
  await expect(page.getByRole("heading", { name: "Waiting for Sagora to review your business" })).toBeVisible({ timeout: 15000 });
  await fitsWidth(page);
  await page.screenshot({ path: `${SHOTS}/4-submitted.png`, fullPage: true });
});

test("staff sign in with a six-digit code on a 320 px phone and approve it", async ({ browser, page }) => {
  const ctx = await browser.newContext({ viewport: { width: 320, height: 640 } });
  const s = await confirmChecks(await ctx.newPage());
  await signUp(s, S);
  await testRun(`UPDATE "user" SET role='staff' WHERE email=?`, S.email);
  await s.goto("/staff/sign-in");
  await s.getByLabel("Email", { exact: true }).fill(S.email);
  await s.getByLabel("Password", { exact: true }).fill(S.password);
  const before = mailsTo(S.email).length;
  await s.getByRole("button", { name: "Sign in" }).click();
  await s.waitForURL(/\/staff\/verify$/);
  await fitsWidth(s);
  await s.screenshot({ path: `${SHOTS}/5-staff-code-320.png` });
  await typeCode(s, S.email, /\/staff\/verify/, before);

  await s.goto("/staff/providers");
  await expect(s.getByRole("heading", { name: "Providers waiting for review" })).toBeVisible();
  await s.waitForLoadState("networkidle");
  const card = s.locator("section").filter({ hasText: P.email });
  await expect(card).toBeVisible();
  // The machine is reviewed on the same card as the business: machine first, then the business.
  await card.locator("button[name=decision][value=approve]").click();
  await expect(card.locator("button[name=decision][value=approve]")).toHaveCount(0);
  await fitsWidth(s);
  await card.locator("button[name=decision][value=approved]").click();
  await expect(s.locator("section").filter({ hasText: P.email })).toHaveCount(0);
  await ctx.close();

  // And the provider is in.
  await page.goto("/provider/sign-in");
  await page.getByLabel("Email", { exact: true }).fill(P.email);
  await page.getByLabel("Password", { exact: true }).fill(P.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/provider\/dashboard$/);
  await fitsWidth(page);
  await page.screenshot({ path: `${SHOTS}/6-dashboard.png`, fullPage: true });
});

test("QA-03: Free on hides a reserved machine, and keeps its date when Availability changes", async ({ page }) => {
  const biz = await testGet(`SELECT b.id FROM provider_business b JOIN "user" u ON u.id = b.user_id WHERE u.email=?`, P.email) as { id: string };
  const machine = await testGet("SELECT id FROM equipment WHERE business_id=?", biz.id) as { id: string };
  const day = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const now = new Date().toISOString();
  // A confirmed booking on that day. The span is stored with a time on it, as travel and setup
  // windows are: the case Karim's filter got wrong.
  await testRun(`INSERT INTO service_request (id, reference, service, acres, preferred_date, district, village, created_at, updated_at)
       VALUES (?, ?, 'harvesting', 3, ?, 'Bombali', 'QA village', ?, ?)`, `qa03-request-${run}`, `SG-QA03${String(run).slice(-5)}`, day, now, now);
  await testRun(`INSERT INTO resource_hold (id, quote_id, request_id, business_id, kind, resource_id, start_date, end_date, block_from, block_to, status, expires_at, created_at)
       VALUES (?, 'qa03-quote', ?, ?, 'equipment', ?, ?, ?, ?, ?, 'converted', '2099-01-01', ?)`,
    `qa03-${run}`, `qa03-request-${run}`, biz.id, machine.id, day, day, `${day}T06:00:00.000Z`, `${day}T18:00:00.000Z`, now);

  await page.goto("/provider/sign-in");
  await page.getByLabel("Email", { exact: true }).fill(P.email);
  await page.getByLabel("Password", { exact: true }).fill(P.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/provider\/(dashboard|setup)/);
  await page.goto("/provider/equipment");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("article.asset")).toHaveCount(1);

  await page.locator("#eq-on").fill(day);
  await expect(page.locator("article.asset")).toHaveCount(0);
  await page.getByRole("button", { name: /^Availability/ }).click();
  await page.getByRole("option", { name: "Available", exact: true }).click();
  await expect(page.locator("#eq-on")).toHaveValue(day);
  await expect(page.locator("article.asset")).toHaveCount(0);
  await fitsWidth(page);
});

test("QA-06: a window on a 320 px phone has a Close button in view, and Escape still closes it", async ({ browser }) => {
  for (const width of [320, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 640 } });
    const page = await confirmChecks(await ctx.newPage());
    await page.goto("/provider/sign-in");
    await page.getByLabel("Email", { exact: true }).fill(P.email);
    await page.getByLabel("Password", { exact: true }).fill(P.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/provider\/dashboard$/);
    await page.goto("/provider/equipment");
    const add = page.getByRole("button", { name: /Add machine/ }).first();
    await add.click();
    const dialog = page.getByRole("dialog");
    const close = dialog.getByRole("button", { name: "Close window" });
    await expect(close).toBeInViewport();
    const box = (await close.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(43.5);
    expect(box.height).toBeGreaterThanOrEqual(43.5); // 44 px, less sub-pixel rounding
    await page.screenshot({ path: `${SHOTS}/7-close-${width}.png` });
    await close.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // And by keyboard: Escape closes, and focus goes back to the button that opened it.
    await add.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(add).toBeFocused();
    await ctx.close();
  }
});

test("cookie choice: nothing is recorded until Accept, then screens are", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const page = await ctx.newPage();
  await page.goto("/");
  const banner = page.getByRole("region", { name: "Cookie choice" });
  await expect(banner).toBeVisible();
  await fitsWidth(page);
  await page.screenshot({ path: `${SHOTS}/8-consent-390.png` });
  const before = Number((await testGet("SELECT COUNT(*) AS n FROM page_view") as { n: number }).n);
  await banner.getByRole("button", { name: "Essential only" }).click();
  await expect(banner).toHaveCount(0);
  await page.goto("/request");
  await page.waitForLoadState("networkidle");
  expect(Number((await testGet("SELECT COUNT(*) AS n FROM page_view") as { n: number }).n)).toBe(before);
  await ctx.close();

  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const p2 = await ctx2.newPage();
  await p2.goto("/");
  await p2.getByRole("region", { name: "Cookie choice" }).getByRole("button", { name: "Accept" }).click();
  await p2.goto("/request");
  await expect.poll(async () => Number((await testGet("SELECT COUNT(*) AS n FROM page_view WHERE path='/request'") as { n: number }).n)).toBeGreaterThan(0);
  await p2.reload();
  await expect(p2.getByRole("region", { name: "Cookie choice" })).toHaveCount(0);
  await ctx2.close();
});

test("the Analytics screen is for administrators, and draws on a phone", async ({ browser }) => {
  await testRun(`UPDATE "user" SET role='admin' WHERE email=?`, S.email);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const s = await confirmChecks(await ctx.newPage());
  await s.goto("/staff/sign-in");
  await s.getByLabel("Email", { exact: true }).fill(S.email);
  await s.getByLabel("Password", { exact: true }).fill(S.password);
  const before = mailsTo(S.email).length;
  await s.getByRole("button", { name: "Sign in" }).click();
  await s.waitForURL(/\/staff\/verify$/);
  await typeCode(s, S.email, /\/staff\/verify/, before);
  await s.goto("/staff/analytics");
  await expect(s.getByRole("heading", { name: "Analytics", level: 1 })).toBeVisible();
  await expect(s.getByRole("heading", { name: "Provider registration" })).toBeVisible();
  await expect(s.getByRole("heading", { name: "Recent sign-ins" })).toBeVisible();
  // The provider who signed in above is listed.
  await expect(s.getByRole("cell", { name: P.email }).first()).toBeVisible();
  await fitsWidth(s);
  await s.screenshot({ path: `${SHOTS}/9-analytics-390.png`, fullPage: true });
  await ctx.close();
  await testRun(`UPDATE "user" SET role='staff' WHERE email=?`, S.email);
});
