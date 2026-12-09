import { expect, test, type Browser, type Page } from "@playwright/test";
import { addMachine, confirmChecks, submitApplication } from "./checks";
import { testAll, testGet, testRun } from "./testdb";
import fs from "node:fs";
import path from "node:path";

/*
 * The provider's register: machines and equipment as two lists (design note of 8 Dec 2026,
 * approved by Joseph). A machine has an engine; equipment goes on the back of one. Which list an
 * item is on is read from its kind. Everything else about the register — photos, faults,
 * retiring, privacy, view-only access — works the same on both lists.
 */

const OUTBOX = path.join(process.cwd(), "data", "dev-outbox.jsonl");
const SHOTS = path.join(process.cwd(), "e2e", "screens");
fs.mkdirSync(SHOTS, { recursive: true });

const run = Date.now();
const P = { business: "Kamara Machinery", phone: "077 606 707", email: `machinery.${run}@example.com`, password: "equipment-2026" };
const MATE = { name: "Watcher Only", phone: "077 808 909", email: `watcher.${run}@example.com`, password: "view-only-2026" };

type Mail = { to: string; subject: string; text: string };
const mailsTo = (email: string): Mail[] =>
  fs.existsSync(OUTBOX)
    ? fs.readFileSync(OUTBOX, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Mail).filter((m) => m.to === email)
    : [];
async function latestCode(email: string): Promise<string> {
  for (let i = 0; i < 60; i++) {
    const m = mailsTo(email).filter((x) => /code is \d{6}/.test(x.text));
    if (m.length) return m[m.length - 1].text.match(/code is (\d{6})/)![1];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no code for ${email}`);
}
async function enterCode(page: Page, email: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = await latestCode(email);
    await page.getByLabel("Digit 1 of 6").click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type(code);
    try {
      await page.waitForURL((u) => !u.pathname.includes("verify-email"), { timeout: 5000 });
      return;
    } catch {
      await page.waitForTimeout(400);
    }
  }
  throw new Error(`verification never completed for ${email}`);
}
async function fresh(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 1728, height: 1117 } });
  return { ctx, page: await confirmChecks(await ctx.newPage()) };
}
async function signIn(page: Page, email: string, password: string) {
  await page.goto("/provider/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/sign-in/);
}
async function signUp(page: Page, who: { business: string; phone: string; email: string; password: string }, district: string, town: string) {
  await page.goto("/provider/sign-up");
  await page.getByLabel("Business name").fill(who.business);
  await page.getByLabel("Your phone number").fill(who.phone);
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Create account" }).click();
  await enterCode(page, who.email);
  await submitApplication(page, { district, town });
  await expect(page.getByText("Waiting for Sagora to review your business")).toBeVisible();
  const u = await testGet(`SELECT id FROM "user" WHERE email=?`, who.email) as { id: string };
  const now = new Date().toISOString();
  await testRun("UPDATE provider_business SET status='approved', reviewed_at=?, updated_at=? WHERE user_id=?", now, now, u.id);
  await testRun("UPDATE equipment SET review='approved', reviewed_at=? WHERE business_id IN (SELECT id FROM provider_business WHERE user_id=?)", now, u.id);
}
/** Anything added in a test is approved straight away, so it reads as Available. */
async function approveAll() {
  await testRun(`UPDATE equipment SET review='approved', reviewed_at=? WHERE review='pending'
     AND business_id IN (SELECT b.id FROM provider_business b JOIN "user" u ON u.id=b.user_id WHERE u.email=?)`,
    new Date().toISOString(), P.email);
}
const list = (page: Page, name: "Machines" | "Equipment") => page.getByRole("tab", { name, exact: true });
const card = (page: Page, name: string) => page.locator("article.asset").filter({ hasText: name });
/** A card opens its details window, where faults, deleting and editing live. */
async function openCard(page: Page, name: string, nth = 0) {
  await page.getByRole("button", { name: `Open ${name}` }).nth(nth).click();
  return page.getByRole("dialog", { name });
}

test.beforeEach(async ({ page }) => { await confirmChecks(page); });

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  // Setup registers a tractor and a plough: one of each list.
  const { ctx, page } = await fresh(browser);
  await signUp(page, P, "Bombali", "Makeni");
  await ctx.close();
});

test("machines and equipment are two lists, each with its own Add", async ({ page }) => {
  await signIn(page, P.email, P.password);
  await page.goto("/provider/equipment");
  await expect(page.getByRole("heading", { name: "My Machines", exact: true })).toBeVisible();

  // Machines first: the tractor from setup, not the plough.
  await expect(list(page, "Machines")).toHaveAttribute("aria-selected", "true");
  await expect(card(page, "Green Tractor")).toBeVisible();
  await expect(card(page, "Shared Plough")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add machine" })).toBeVisible();

  // Equipment: the plough, not the tractor, and its own button.
  await list(page, "Equipment").click();
  await expect(card(page, "Shared Plough")).toBeVisible();
  await expect(card(page, "Green Tractor")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add equipment" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add machine" })).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${SHOTS}/22-equipment-list.png`, fullPage: true });

  // What the provider is ready for sits below the filters, never under them, including on a
  // narrower desktop where the filters wrap onto two rows (Joseph, 9 Dec 2026).
  // The filters also start below the page title at every width.
  for (const width of [1728, 1440, 1280, 1100, 900]) {
    await page.setViewportSize({ width, height: 900 });
    const head = await page.locator(".pagehead").boundingBox();
    const strip = await page.locator(".readiness-strip").boundingBox();
    const bar = await page.locator(".equipment__top").boundingBox();
    expect(bar!.y, `filters at ${width}px`).toBeGreaterThanOrEqual(head!.y + head!.height - 1);
    expect(strip!.y, `strip at ${width}px`).toBeGreaterThanOrEqual(bar!.y + bar!.height - 1);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: `${SHOTS}/22-equipment-1280.png` });
  await page.screenshot({ path: `${SHOTS}/22-equipment-900.png`, fullPage: true });
  await page.setViewportSize({ width: 1728, height: 1117 });

  // A link can open on the equipment.
  await page.goto("/provider/equipment?list=equipment");
  await expect(list(page, "Equipment")).toHaveAttribute("aria-selected", "true");
});

test("a machine is validated, then added, and Add machine offers no implements", async ({ page }) => {
  await signIn(page, P.email, P.password);
  await page.goto("/provider/equipment");
  await page.getByRole("button", { name: "Add machine" }).click();
  const d = page.getByRole("dialog", { name: "Add machine" });
  // Implements are added from the Equipment list now.
  await expect(d.locator("select[name=machineFamily] option", { hasText: /Implement/ })).toHaveCount(0);

  // Each step is checked before moving on.
  await d.getByRole("button", { name: "Continue" }).click();
  await expect(d.getByText("Choose the equipment type")).toBeVisible();
  await d.locator("select[name=machineFamily]").selectOption("tractor");
  await d.locator("select[name=machineType]").selectOption({ index: 1 });
  await d.getByRole("button", { name: "Continue" }).click();
  await expect(d.getByText("Enter the brand")).toBeVisible();

  await d.locator("[name=brand]").fill("Massey");
  await d.locator("[name=model]").fill("Ferguson 375");
  await d.locator("[name=identifier]").fill(`AAA-${run}`);
  await d.locator("select[name=ownership]").selectOption("owned");
  await d.getByRole("button", { name: "Continue" }).click();
  await d.getByRole("button", { name: "Continue" }).click();
  await expect(d.getByText("Choose what this equipment is used for")).toBeVisible();
  await d.getByRole("checkbox", { name: "Ploughing", exact: true }).check();
  // A required specification left out is caught here, not after the photos.
  await d.getByRole("button", { name: "Continue" }).click();
  await expect(d.getByRole("alert")).toContainText("without it this machine cannot be put on a job");
  for (const field of await d.locator(".asset-specs > .field").all()) {
    const label = (await field.locator("label").textContent()) ?? "";
    if (!label.includes("(required)")) continue;
    const select = field.locator("select");
    if (await select.count()) await select.selectOption({ index: 1 });
    else await field.locator("input").fill(/horsepower|power/i.test(label) ? "75" : "3");
  }
  await d.getByRole("button", { name: "Continue" }).click();
  await d.getByRole("button", { name: "Add machine" }).click();
  await expect(page.getByText("Massey Ferguson 375 added to your equipment.").first()).toBeVisible();
  await approveAll();

  await page.reload();
  await expect(card(page, "Massey Ferguson 375").getByText("Available")).toBeVisible();
});

test("equipment names the machines that can pull it, as something to check rather than approved", async ({ page }) => {
  await signIn(page, P.email, P.password);
  await page.goto("/provider/equipment?list=equipment");
  await page.getByRole("button", { name: "Add equipment" }).click();
  const d = page.getByRole("dialog", { name: "Add equipment" });
  await expect(d.getByRole("heading", { name: "Add equipment" })).toBeVisible();

  // One question, grouped by what the work is for.
  const what = d.getByLabel("What equipment is it?");
  await expect(what.locator("optgroup[label='Soil']")).toHaveCount(1);
  await expect(what.locator("optgroup[label='Moving things']")).toHaveCount(1);
  const harrow = await what.locator("option").evaluateAll((os) =>
    os.map((o) => (o as HTMLOptionElement).value).find((v) => v.startsWith("harrow|")));
  await what.selectOption(harrow!);
  await d.locator("[name=brand]").fill("Disc");
  await d.locator("[name=model]").fill("Harrow 16");
  await d.locator("[name=identifier]").fill(`HAR-${run}`);
  await d.locator("select[name=ownership]").selectOption("owned");
  await d.getByRole("button", { name: "Continue" }).click();

  // Only the machines it can be hitched to are offered: both tractors.
  const pull = d.getByRole("group", { name: "Which machines can pull or carry it?" });
  await expect(pull.getByRole("checkbox")).toHaveCount(2);
  await pull.getByRole("checkbox", { name: "Green Tractor" }).check();
  for (const field of await d.locator(".asset-specs > .field").all()) {
    const label = (await field.locator("label").textContent()) ?? "";
    if (!label.includes("(required)")) continue;
    const select = field.locator("select");
    if (await select.count()) await select.selectOption({ index: 1 });
    else await field.locator("input").fill(/minimum|needs|required power/i.test(label) ? "30" : "3");
  }
  const services = d.getByRole("group", { name: "Services" });
  await services.getByRole("checkbox").first().check();
  await d.getByRole("button", { name: "Continue" }).click();
  await d.getByRole("button", { name: "Add equipment" }).click();
  await expect(page.getByText("Disc Harrow 16 added to your equipment.").first()).toBeVisible();
  await approveAll();

  await page.reload();
  await expect(card(page, "Disc Harrow 16")).toBeVisible();
  await list(page, "Machines").click();
  await expect(card(page, "Disc Harrow 16")).toHaveCount(0);

  // The pair is recorded as needing a check, with nobody's name on it as the decider.
  const rows = await testAll(`SELECT p.verdict, p.decided_by, m.name AS machine FROM asset_pairing p
       JOIN equipment i ON i.id=p.implement_id JOIN equipment m ON m.id=p.machine_id
       WHERE i.name='Disc Harrow 16'`) as { verdict: string; decided_by: string; machine: string }[];
  expect(rows.length).toBeGreaterThan(0);
  for (const r of rows) expect(r).toMatchObject({ verdict: "checking", decided_by: "", machine: "Green Tractor" });
});

test("a photo can be added, shows on the card, and is private to the business", async ({ page, browser }) => {
  await signIn(page, P.email, P.password);
  await page.goto("/provider/equipment");
  const details = await openCard(page, "Massey Ferguson 375");
  // Any real picture will do: a small screenshot is one. The browser shrinks it to a JPEG before it is sent.
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 40, height: 30 } });
  await details.locator(".asset__photo-form input[type=file]").setInputFiles({ name: "tractor.png", mimeType: "image/png", buffer: png });
  await expect(card(page, "Massey Ferguson 375").locator("img.asset__picture")).toHaveAttribute("src", /\/provider\/equipment\/photo\//);
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(page.getByText("Close without saving?")).toHaveCount(0);

  const src = await card(page, "Massey Ferguson 375").locator("img.asset__picture").getAttribute("src");
  const mine = await page.request.get(src!);
  expect(mine.headers()["content-type"]).toBe("image/jpeg");

  // Knowing the address is not enough.
  const stranger = await browser.newContext();
  const theirs = await stranger.request.get(new URL(src!, page.url()).toString(), { maxRedirects: 0 });
  expect(theirs.headers()["content-type"] ?? "").not.toContain("image");
  await stranger.close();
});

test("two identical machines stay distinct", async ({ page }) => {
  await signIn(page, P.email, P.password);
  await page.goto("/provider/equipment");
  // The same name again: this is a second physical machine, not a duplicate to merge.
  await addMachine(page, { family: "tractor", brand: "Massey", model: "Ferguson 375", services: ["Ploughing"] });
  await approveAll();
  await page.reload();
  await expect(card(page, "Massey Ferguson 375")).toHaveCount(2);
  const rows = await testAll("SELECT DISTINCT identifier FROM equipment WHERE name='Massey Ferguson 375'") as { identifier: string }[];
  expect(rows).toHaveLength(2);
});

test("a blocking fault takes equipment out of service; a minor one on a machine does not", async ({ page }) => {
  // Adds two items and records two faults: more than the default 30 seconds on a busy machine.
  test.setTimeout(120_000);
  await signIn(page, P.email, P.password);
  await page.goto("/provider/equipment");
  await addMachine(page, { family: "implement", type: /plough/i, brand: "Three", model: "furrow plough", services: ["Ploughing"] });
  await addMachine(page, { family: "harvester", brand: "Rice", model: "harvester", services: ["Harvesting"] });
  await approveAll();

  // Blocking fault on the plough, on the Equipment list.
  await page.goto("/provider/equipment?list=equipment");
  let details = await openCard(page, "Three furrow plough");
  await details.getByRole("tab", { name: "Faults and repairs" }).click();
  await details.getByRole("button", { name: "Report a fault" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("What is wrong?").fill("Hydraulic leak on the left arm");
  await d.getByRole("button", { name: "Record fault" }).click();
  await expect(d.page().getByText("now out of service")).toBeVisible();
  await page.reload();
  await expect(card(page, "Three furrow plough").getByText("Out of service")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${SHOTS}/22-equipment.png`, fullPage: true });

  // Minor fault on the harvester, on the Machines list: still available.
  await page.goto("/provider/equipment");
  details = await openCard(page, "Rice harvester");
  await details.getByRole("tab", { name: "Faults and repairs" }).click();
  await details.getByRole("button", { name: "Report a fault" }).click();
  d = page.getByRole("dialog");
  await d.getByRole("radio", { name: "Still usable" }).check();
  await d.getByLabel("What is wrong?").fill("Cracked mirror");
  await d.getByRole("button", { name: "Record fault" }).click();
  await expect(d.page().getByText("can still be used")).toBeVisible();
  await page.reload();
  const h = card(page, "Rice harvester");
  await expect(h.getByText("Available")).toBeVisible();
  await expect(h.getByText("Needs attention")).toBeVisible();
});

test("fixing a fault returns the equipment to service and keeps the record", async ({ page }) => {
  await signIn(page, P.email, P.password);
  await page.goto("/provider/equipment?list=equipment");
  const plough = card(page, "Three furrow plough");
  await expect(plough.getByText("Out of service")).toBeVisible();
  const details = await openCard(page, "Three furrow plough");
  await details.getByRole("tab", { name: "Faults and repairs" }).click();
  await details.getByRole("button", { name: "Mark fixed" }).click();
  // Wait for the screen to catch up before reloading: a reload straight after the click races
  // the server action.
  await expect(plough.getByText("Available")).toBeVisible();
  await page.reload();
  await expect(card(page, "Three furrow plough").getByText("Available")).toBeVisible();

  // The fault is resolved, not deleted: the history survives.
  const rows = await testAll(
    `SELECT f.description, f.resolved_at FROM equipment_fault f JOIN equipment e ON e.id=f.equipment_id
     WHERE e.name='Three furrow plough'`,
  ) as { description: string; resolved_at: string | null }[];
  expect(rows).toHaveLength(1);
  expect(rows[0].description).toContain("Hydraulic leak");
  expect(rows[0].resolved_at).not.toBeNull();
});

test("a retired machine stays readable but cannot be chosen", async ({ page }) => {
  await signIn(page, P.email, P.password);
  await page.goto("/provider/equipment");
  await (await openCard(page, "Rice harvester")).getByRole("button", { name: "Delete equipment" }).click();
  await page.getByRole("dialog", { name: "Delete equipment" }).getByRole("button", { name: "Delete equipment" }).click();
  await expect(card(page, "Rice harvester").getByText("Retired", { exact: true })).toBeVisible();
  await page.reload();

  const retired = card(page, "Rice harvester");
  await expect(retired).toBeVisible();                   // still readable
  await expect(retired.getByText("Retired", { exact: true })).toBeVisible();
  await expect(retired.getByText("Available")).toHaveCount(0);
  const row = await testGet("SELECT status FROM equipment WHERE name='Rice harvester'") as { status: string };
  expect(row.status).toBe("retired");

  // And it can come back.
  await (await openCard(page, "Rice harvester")).getByRole("button", { name: "Bring back into service" }).click();
  await expect(card(page, "Rice harvester").getByText("Available")).toBeVisible();
});

test("one provider cannot see or touch another provider's machines", async ({ browser }) => {
  const other = { business: "Sesay Hire", phone: "077 303 303", email: `sesay.${run}@example.com`, password: "other-provider-26" };
  const o = await fresh(browser);
  await signUp(o.page, other, "Port Loko", "Lunsar");
  await o.page.goto("/provider/equipment");
  await expect(o.page.getByText("Massey Ferguson 375")).toHaveCount(0);
  await expect(o.page.getByText("Rice harvester")).toHaveCount(0);
  await list(o.page, "Equipment").click();
  await expect(o.page.getByText("Disc Harrow 16")).toHaveCount(0);
  await o.ctx.close();
});

test("a view-only teammate sees the register but cannot change it", async ({ page, browser }) => {
  await signIn(page, P.email, P.password);
  await page.goto("/provider/team");
  await page.getByRole("button", { name: "Invite team member" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Full name").fill(MATE.name);
  await d.getByLabel("Phone number").fill(MATE.phone);
  await d.getByLabel("Email address").fill(MATE.email);
  await d.getByLabel("Role").selectOption("operator");
  await d.getByLabel("Permissions").selectOption("view_jobs");
  await d.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText(`Invitation sent to ${MATE.email}`)).toBeVisible();

  await expect
    .poll(() => mailsTo(MATE.email).filter((m) => /\/provider\/join\//.test(m.text)).length, { timeout: 10_000 })
    .toBeGreaterThan(0);
  const mail = mailsTo(MATE.email).find((m) => /\/provider\/join\//.test(m.text))!;
  const link = mail.text.match(/(http\S+\/provider\/join\/\S+)/)![1];
  const m = await fresh(browser);
  await m.page.goto(link);
  await m.page.getByLabel("Password", { exact: true }).fill(MATE.password);
  await m.page.getByLabel("Confirm Password", { exact: true }).fill(MATE.password);
  await m.page.getByRole("button", { name: "Join the team" }).click();

  await signIn(m.page, MATE.email, MATE.password);
  await m.page.goto("/provider/equipment");
  await expect(m.page.getByText("Massey Ferguson 375").first()).toBeVisible();   // can read
  await expect(m.page.getByRole("button", { name: "Add machine" })).toHaveCount(0);
  await list(m.page, "Equipment").click();
  await expect(m.page.getByRole("button", { name: "Add equipment" })).toHaveCount(0);
  await list(m.page, "Machines").click();
  const details = await openCard(m.page, "Massey Ferguson 375");
  await expect(details.getByRole("button", { name: "Edit" })).toHaveCount(0);
  await details.getByRole("tab", { name: "Faults and repairs" }).click();
  await expect(details.getByRole("button", { name: "Report a fault" })).toHaveCount(0);
  await m.ctx.close();
});
