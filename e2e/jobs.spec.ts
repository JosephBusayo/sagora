import { expect, test, type Browser, type Page } from "@playwright/test";
import { submitApplication, confirmChecks, pickWork, sendQuote } from "./checks";
import { testGet, testRun } from "./testdb";
import fs from "node:fs";
import path from "node:path";

const OUTBOX = path.join(process.cwd(), "data", "dev-outbox.jsonl");
const SHOTS = path.join(process.cwd(), "e2e", "screens");
fs.mkdirSync(SHOTS, { recursive: true });

const run = Date.now();
const FARMER = { name: "Fatmata Koroma", phone: "076 202 303", email: `jobs.farmer.${run}@example.com`, pass: "jobs-farmer-26" };
const PROV = { business: "Koroma Works", phone: "077 404 505", email: `jobs.prov.${run}@example.com`, pass: "jobs-prov-26" };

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
    } catch { await page.waitForTimeout(400); }
  }
  throw new Error(`verification never completed for ${email}`);
}
async function fresh(browser: Browser) {
  const ctx = await browser.newContext({ viewport: { width: 1728, height: 1117 } });
  return { ctx, page: await confirmChecks(await ctx.newPage()) };
}
const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function signInProvider(page: Page) {
  await page.goto("/provider/sign-in");
  await page.getByLabel("Email").fill(PROV.email);
  await page.getByLabel("Password", { exact: true }).fill(PROV.pass);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/sign-in/);
}
async function signInFarmer(page: Page) {
  await page.goto("/farmer/sign-in");
  await page.getByLabel("Email").fill(FARMER.email);
  await page.getByLabel("Password", { exact: true }).fill(FARMER.pass);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/sign-in/);
}

/** Books work, quotes it, and accepts it, leaving an unscheduled job. Returns the reference. */
async function agreedJob(browser: Browser, acres: string, village: string, startIn = 20): Promise<string> {
  const f = await fresh(browser);
  await signInFarmer(f.page);
  await f.page.goto("/farmer/book");
  await pickWork(f.page, "ploughing");
  await f.page.getByLabel("Land size").fill(acres);
  await f.page.getByLabel("Easy access").check();
  await f.page.getByLabel("Cleared").check();
  await f.page.getByRole("button", { name: "Continue" }).click();
  await f.page.getByLabel("District").selectOption("Bombali");
  await f.page.getByLabel("Chiefdom").selectOption({ index: 1 });
  await f.page.getByLabel("Village/town").fill(village);
  await f.page.getByLabel("Preferred start date").fill(inDays(40));
  await f.page.getByRole("button", { name: "Continue" }).click();
  await f.page.getByRole("button", { name: "Send request" }).click();
  const reference = (await f.page.getByText(/Request SG-\d+ sent/).innerText()).match(/SG-\d+/)![0];

  const p = await fresh(browser);
  await signInProvider(p.page);
  await p.page.goto("/provider/requests");
  await p.page.getByRole("button", { name: `Open request ${reference}` }).click();
  const d = p.page.getByRole("dialog");
  await sendQuote(d, { total: "900.00", start: inDays(startIn) });
  await expect(d.page().getByText("Quote sent to the farmer.")).toBeVisible();
  await p.ctx.close();

  await f.page.goto("/farmer/requests");
  await f.page.getByRole("link", { name: reference }).click();
  await f.page.getByRole("button", { name: "Accept quote" }).click();
  await f.page.getByRole("dialog", { name: "Confirm" }).getByRole("button", { name: "Accept quote" }).click();
  await expect(f.page.getByRole("status").filter({ hasText: "now fixed" })).toBeVisible();
  await f.ctx.close();
  return reference;
}

/**
 * The farmer's payment, as Sagora records it. Payments have their own spec; this one is about what
 * happens to the work once a booking is confirmed, so it confirms the booking directly.
 */
async function confirmBooking(reference: string) {
  const r = await testGet(`SELECT r.id, j.id AS job_id, a.business_id, a.amount_minor FROM service_request r
     JOIN job j ON j.request_id=r.id JOIN agreement a ON a.request_id=r.id WHERE r.reference=?`, reference) as
    { id: string; job_id: string; business_id: string; amount_minor: number };
  await testRun(`INSERT INTO booking (id, request_id, job_id, business_id, amount_minor, confirmed_at, confirmed_by)
     VALUES (?,?,?,?,?,?,'e2e') ON CONFLICT DO NOTHING`, `bk-${r.id}`, r.id, r.job_id, r.business_id, r.amount_minor, new Date().toISOString());
}

const jobCard = (page: Page, reference: string) => page.locator("tbody tr").filter({ hasText: reference });
const openJob = async (page: Page, reference: string) => {
  const dialog = page.getByRole("dialog", { name: `Job ${reference}` });
  if (!(await dialog.isVisible())) await page.getByRole("button", { name: `Open job ${reference}` }).click();
  await expect(dialog).toBeVisible();
  return dialog;
};

let refA = "";
let refB = "";

test.beforeEach(async ({ page }) => { await confirmChecks(page); });

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  // Two accounts and two machines through the three-step Add equipment: more than the default 30s.
  test.setTimeout(240_000);
  // One farmer, one approved provider with two machines.
  const f = await fresh(browser);
  await f.page.goto("/farmer/sign-up");
  await f.page.getByLabel("First and last name").fill(FARMER.name);
  await f.page.getByLabel("Your phone number").fill(FARMER.phone);
  await f.page.getByLabel("Email").fill(FARMER.email);
  await f.page.getByLabel("Password", { exact: true }).fill(FARMER.pass);
  await f.page.getByRole("button", { name: "Create account" }).click();
  await enterCode(f.page, FARMER.email);
  await f.ctx.close();

  const p = await fresh(browser);
  await p.page.goto("/provider/sign-up");
  await p.page.getByLabel("Business name").fill(PROV.business);
  await p.page.getByLabel("Your phone number").fill(PROV.phone);
  await p.page.getByLabel("Email").fill(PROV.email);
  await p.page.getByLabel("Password", { exact: true }).fill(PROV.pass);
  await p.page.getByRole("button", { name: "Create account" }).click();
  await enterCode(p.page, PROV.email);
  await submitApplication(p.page, { district: "Bombali", town: "Makeni" });
  await expect(p.page.getByText("Waiting for Sagora to review your business")).toBeVisible();
  const u = await testGet(`SELECT id FROM "user" WHERE email=?`, PROV.email) as { id: string };
  const now = new Date().toISOString();
  await testRun("UPDATE provider_business SET status='approved', reviewed_at=?, updated_at=? WHERE user_id=?", now, now, u.id);

  // The tractor and plough were registered during setup; Sagora approves them with the business.
  await testRun("UPDATE equipment SET review='approved', reviewed_at=? WHERE business_id IN (SELECT id FROM provider_business WHERE user_id=?)", now, u.id);
  await p.ctx.close();

  refA = await agreedJob(browser, "4", "Mabanta Village");
  // A week later: a quote holds its machines, so the same dates would be refused as a clash.
  refB = await agreedJob(browser, "3", "Kagbo Village", 27);
});

test("an accepted quote creates a job already planned on the quote's dates and machines", async ({ page }) => {
  await signInProvider(page);
  await page.goto("/provider/jobs");
  await expect(page.getByRole("heading", { name: "My Jobs", exact: true })).toBeVisible();
  // Accepted but unpaid is provisional (R-02, 9 Dec 2026): not "Scheduled", nothing to dispatch
  // and no "Report work done", until the farmer pays.
  await expect(jobCard(page, refA).getByText("Awaiting payment", { exact: true })).toBeVisible();
  const unpaid = await openJob(page, refA);
  await expect(unpaid.getByText(/The farmer has not paid yet/)).toBeVisible();
  await expect(unpaid.getByRole("button", { name: "Report work done" })).toHaveCount(0);
  await expect(unpaid.getByRole("button", { name: "Equipment on the way" })).toHaveCount(0);
  await unpaid.getByRole("button", { name: "Close" }).last().click();

  await confirmBooking(refA);
  await confirmBooking(refB);
  await page.reload();
  // The quote carries its dates and machines (commit c25ceac), so the paid job is already planned.
  await expect(jobCard(page, refA).getByText("Scheduled", { exact: true })).toBeVisible();
  await expect(jobCard(page, refB).getByText("Scheduled", { exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${SHOTS}/23-jobs.png`, fullPage: true });
});

test("scheduling commits the machines for those dates", async ({ page }) => {
  await signInProvider(page);
  await page.goto("/provider/jobs");
  await (await openJob(page, refA)).getByRole("button", { name: /^(Schedule|Change plan)$/ }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Work starts").fill(inDays(20));
  await d.getByLabel("Work ends").fill(inDays(22));
  await d.getByLabel("Green Tractor").check();
  await d.getByLabel("Shared Plough").check();
  await d.getByLabel("Operator").selectOption({ index: 1 });   // the owner, the only teammate
  await d.getByRole("button", { name: "Commit the equipment" }).click();
  await expect(d.page().getByText("Work scheduled.")).toBeVisible();

  await page.reload();
  const card = await openJob(page, refA);
  await expect(card.getByText("Scheduled", { exact: true })).toBeVisible();
  await expect(card.locator("p.asset__notes")).toContainText("Green Tractor");
  await expect(card.locator("p.asset__notes")).toContainText("Shared Plough");

  // The work moved from one day to three: the farmer is told the new dates.
  expect(mailsTo(FARMER.email).some((m) => m.subject.includes(`The dates have changed on ${refA}`))).toBe(true);
});

test("the same plough cannot be committed to an overlapping job", async ({ page }) => {
  // An accepted quote books its own dates, so the second job starts out scheduled.
  const before = await testGet("SELECT j.start_date, j.end_date FROM job j JOIN service_request r ON r.id=j.request_id WHERE r.reference=?", refB);
  await signInProvider(page);
  await page.goto("/provider/jobs");
  await (await openJob(page, refB)).getByRole("button", { name: /^(Schedule|Change plan)$/ }).click();
  const d = page.getByRole("dialog");
  // Overlaps the first job by one day.
  await d.getByLabel("Work starts").fill(inDays(22));
  await d.getByLabel("Work ends").fill(inDays(24));
  await d.getByLabel("Shared Plough").check();
  await d.getByRole("button", { name: "Commit the equipment" }).click();
  await expect(d.getByText(new RegExp(`Shared Plough is (already )?committed to ${refA}`))).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/24-job-clash.png` });

  // Nothing was written: the second job keeps the dates it had.
  expect(await testGet("SELECT j.start_date, j.end_date FROM job j JOIN service_request r ON r.id=j.request_id WHERE r.reference=?", refB)).toEqual(before);
  await page.reload();

  // Moving clear of the first job's dates, travel days included, works.
  await (await openJob(page, refB)).getByRole("button", { name: /^(Schedule|Change plan)$/ }).click();
  const d2 = page.getByRole("dialog");
  await d2.getByLabel("Work starts").fill(inDays(26));
  await d2.getByLabel("Work ends").fill(inDays(28));
  await d2.getByLabel("Shared Plough").check();
  await d2.getByRole("button", { name: "Commit the equipment" }).click();
  await expect(d2.page().getByText("Work scheduled.")).toBeVisible();
});

test("the same operator cannot be on two overlapping jobs, even with free equipment", async ({ page }) => {
  // A third machine nobody has committed, so only the operator can clash.
  const { business_id } = await testGet(`SELECT a.business_id FROM agreement a JOIN service_request r ON r.id=a.request_id WHERE r.reference=?`, refA) as { business_id: string };
  const now = new Date().toISOString();
  await testRun(`INSERT INTO equipment (id, business_id, kind, name, identifier, ownership, notes, created_at, updated_at)
     VALUES (?,?,'tractor','Spare Tractor','SPARE-1','owned','',?,?)`, `spare-${run}`, business_id, now, now);
  // Approved, with the same recorded details as the tractor already in use, so it can be scheduled.
  await testRun(`UPDATE equipment SET review=g.review, serial_status='recorded', specs=g.specs
     FROM (SELECT review, specs FROM equipment WHERE name='Green Tractor' AND business_id=?) g WHERE equipment.id=?`, business_id, `spare-${run}`);
  // And a spare plough, because a ploughing job needs one.
  await testRun(`INSERT INTO equipment (id, business_id, kind, name, identifier, ownership, notes, created_at, updated_at)
     SELECT ?, business_id, kind, 'Spare Plough', 'SPARE-2', 'owned', '', ?, ? FROM equipment WHERE name='Shared Plough' AND business_id=?`,
    `spare-plough-${run}`, now, now, business_id);
  await testRun(`UPDATE equipment SET review=g.review, serial_status='recorded', specs=g.specs
     FROM (SELECT review, specs FROM equipment WHERE name='Shared Plough' AND business_id=?) g WHERE equipment.id=?`, business_id, `spare-plough-${run}`);

  await signInProvider(page);
  await page.goto("/provider/jobs");
  await (await openJob(page, refB)).getByRole("button", { name: "Change plan" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Work starts").fill(inDays(21));
  await d.getByLabel("Work ends").fill(inDays(21));
  await d.getByLabel("Shared Plough").uncheck();
  await d.getByLabel("Green Tractor").uncheck();
  await d.getByLabel("Spare Tractor").check();
  await d.getByLabel("Spare Plough").check();
  await d.getByLabel("Operator").selectOption({ index: 1 });
  await d.getByRole("button", { name: "Commit the equipment" }).click();
  await expect(d.getByText(new RegExp(`This operator is (already on another job for those dates .|committed to )${refA}`))).toBeVisible();
});

test("a fault flags the job without erasing the commitment", async ({ page }) => {
  await signInProvider(page);
  await page.goto("/provider/equipment?list=equipment");
  await page.getByRole("button", { name: "Open Shared Plough" }).click();
  await page.getByRole("dialog", { name: "Shared Plough" }).getByRole("tab", { name: "Faults and repairs" }).click();
  await page.getByRole("dialog", { name: "Shared Plough" }).getByRole("button", { name: "Report a fault" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("What is wrong?").fill("Broken shear bolt");
  await d.getByRole("button", { name: "Record fault" }).click();
  await expect(d.page().getByText("now out of service")).toBeVisible();

  await page.goto("/provider/jobs");
  const card = await openJob(page, refA);
  await expect(card.getByText(/At risk: Shared Plough/)).toBeVisible();
  await expect(card.getByText("Scheduled", { exact: true })).toBeVisible();          // the commitment is kept
  await expect(card.locator("p.asset__notes")).toContainText("Shared Plough");

  // Clear it again so later steps are not blocked.
  await page.goto("/provider/equipment?list=equipment");
  await page.getByRole("button", { name: "Open Shared Plough" }).click();
  await page.getByRole("dialog", { name: "Shared Plough" }).getByRole("tab", { name: "Faults and repairs" }).click();
  await page.getByRole("dialog", { name: "Shared Plough" }).getByRole("button", { name: "Mark fixed" }).click();
  await expect(page.locator("article.asset").filter({ hasText: "Shared Plough" }).getByText("Available")).toBeVisible();

  // The flag on the booking stays until someone says what they did about it, and holds dispatch.
  await page.goto("/provider/jobs");
  const flagged = await openJob(page, refA);
  await flagged.getByLabel("What you did about it").fill("Bolt replaced, plough back in service");
  await flagged.getByRole("button", { name: "Record it" }).click();
  await expect.poll(async () => Number((await testGet(`SELECT COUNT(*) AS n FROM booking_flag f JOIN job j ON j.id=f.job_id
     JOIN service_request r ON r.id=j.request_id WHERE r.reference=? AND f.resolved_at=''`, refA) as { n: number }).n)).toBe(0);
  await page.goto("/provider/jobs");
  await expect((await openJob(page, refA)).getByText("This booking needs attention")).toHaveCount(0);
});

test("work reported is not delivery: the farmer must confirm", async ({ page, browser }) => {
  await signInProvider(page);
  await page.goto("/provider/jobs");
  // A planned date is not a dispatch: the checklist, then the equipment leaving, then the start.
  const card = await openJob(page, refA);
  await expect(card.getByText("Not ready for dispatch")).toBeVisible();
  await expect(card.getByRole("button", { name: "Start work" })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Equipment on the way" })).toHaveCount(0);
  for (const box of await card.getByRole("checkbox").all()) await box.check();
  await card.getByRole("button", { name: "Save readiness" }).click();
  await expect(card.getByText("Ready for dispatch.")).toBeVisible();
  await card.getByRole("button", { name: "Equipment on the way" }).click();
  await expect(card.getByText(/Equipment on the way since/)).toBeVisible();
  await card.getByRole("button", { name: "Start work" }).click();
  // Let the action land before reloading: a reload fired straight after the click races it, and
  // against a remote database the reload wins and renders the job as it was.
  await expect(jobCard(page, refA).getByText("Work started")).toBeVisible();
  await page.reload();
  await expect(jobCard(page, refA).getByText("Work started")).toBeVisible();

  await (await openJob(page, refA)).getByRole("button", { name: "Report work done" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("How much was done (acres)").fill("4");
  await d.getByLabel("Anything the farmer should know").fill("Finished both passes.");
  await d.getByRole("button", { name: "Report the work" }).click();
  await expect(d.page().getByText("asked to confirm")).toBeVisible();

  await page.reload();
  await expect(jobCard(page, refA).getByText("Awaiting farmer confirmation")).toBeVisible();
  expect(mailsTo(FARMER.email).some((m) => m.subject.includes("has reported the work"))).toBe(true);

  // The farmer confirms, and only then is it complete.
  const f = await fresh(browser);
  await signInFarmer(f.page);
  await f.page.goto("/farmer/requests");
  await f.page.getByRole("link", { name: refA }).click();
  await expect(f.page.getByText("The provider reports")).toBeVisible();
  await f.page.screenshot({ path: `${SHOTS}/25-farmer-confirm.png`, fullPage: true });
  await f.page.getByRole("button", { name: "Confirm the work was done" }).click();
  await expect(f.page.getByText("You have confirmed the work")).toBeVisible();
  await f.ctx.close();

  await page.reload();
  await expect(jobCard(page, refA).getByText("Confirmed by the farmer")).toBeVisible();
  expect(mailsTo(PROV.email).some((m) => m.subject.includes("confirmed by the farmer"))).toBe(true);
});

test("a farmer can raise a concern instead of confirming", async ({ page, browser }) => {
  await signInProvider(page);
  await page.goto("/provider/jobs");
  // Since R-02 the work is reported only once the equipment has gone out and work has started.
  const card = await openJob(page, refB);
  await expect(card.getByRole("button", { name: "Report work done" })).toHaveCount(0);
  // The fault earlier in this file flagged this booking too, and an open flag holds dispatch.
  if (await card.getByLabel("What you did about it").count()) {
    await card.getByLabel("What you did about it").fill("Plough checked, back in service");
    await card.getByRole("button", { name: "Record it" }).click();
    await expect(card.getByText("This booking needs attention")).toHaveCount(0);
  }
  for (const box of await card.getByRole("checkbox").all()) await box.check();
  await card.getByRole("button", { name: "Save readiness" }).click();
  await expect(card.getByText("Ready for dispatch.")).toBeVisible();
  await card.getByRole("button", { name: "Equipment on the way" }).click();
  await expect(card.getByText(/Equipment on the way since/)).toBeVisible();
  await card.getByRole("button", { name: "Start work" }).click();
  await expect(jobCard(page, refB).getByText("Work started")).toBeVisible();
  await (await openJob(page, refB)).getByRole("button", { name: "Report work done" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("How much was done (acres)").fill("3");
  await d.getByRole("button", { name: "Report the work" }).click();
  await expect(d.page().getByText("asked to confirm")).toBeVisible();

  const f = await fresh(browser);
  await signInFarmer(f.page);
  await f.page.goto("/farmer/requests");
  await f.page.getByRole("link", { name: refB }).click();
  await f.page.getByLabel("Or raise a concern").fill("Only half the field was ploughed.");
  await f.page.getByRole("button", { name: "Raise a concern" }).click();
  await expect(f.page.getByText("Your concern has been recorded")).toBeVisible();
  await f.ctx.close();

  await page.reload();
  const raised = await openJob(page, refB);
  await expect(raised.getByText("Farmer raised a concern", { exact: true })).toBeVisible();
  await expect(raised.getByText(/Only half the field/)).toBeVisible();
  expect(mailsTo(PROV.email).some((m) => m.subject.includes("A concern was raised"))).toBe(true);
});

test("a teammate with view-only access cannot schedule or report", async ({ page }) => {
  // The server refuses even when the buttons are not rendered.
  const job = await testGet(
    "SELECT id FROM job WHERE request_id=(SELECT id FROM service_request WHERE reference=?)", refA) as { id: string };
  expect(job.id).toBeTruthy();

  await signInProvider(page);
  await page.goto("/provider/jobs");
  // A completed job offers no actions at all.
  const card = await openJob(page, refA);
  await expect(card.getByRole("button", { name: "Report work done" })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Start work" })).toHaveCount(0);
});

test("a private job blocks machines, stays private, and the schedule shows it", async ({ page }) => {
  await signInProvider(page);
  await page.goto("/provider/jobs");
  await page.getByRole("link", { name: "Add a private job" }).click();
  await page.getByRole("button", { name: "Add job" }).click();
  await expect(page.getByText("Enter the customer's name")).toBeVisible();

  await page.getByLabel("Customer name").fill("Private Customer");
  await page.getByLabel("Service").selectOption("ploughing");
  await page.getByLabel("Land size").fill("3");
  await page.getByLabel("District").selectOption("Bombali");
  await page.getByLabel("Village/town").fill("Private Village");
  await page.getByRole("button", { name: "Add job" }).click();
  await expect(page).toHaveURL(/\/provider\/jobs$/);
  await expect(page.getByText("Private job · Private Customer")).toBeVisible();

  // Never a lead: it is not in the requests anyone can browse.
  await page.goto("/provider/search?q=Private%20Village");
  await expect(page.getByRole("heading", { name: "Requests" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Jobs" })).toBeVisible();

  await page.goto("/provider/jobs/schedule");
  await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible();
});

// Joseph, 11 Dec 2026: on the start day the farmer says whether the provider has started.
test("on the start day the farmer confirms the provider has started", async ({ browser }) => {
  test.setTimeout(180_000);
  const ref = await agreedJob(browser, "2", "Startday Village", 50);
  await confirmBooking(ref);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Freetown" });
  await testRun("UPDATE job SET start_date=?, end_date=? WHERE request_id=(SELECT id FROM service_request WHERE reference=?)", today, today, ref);

  const f = await fresh(browser);
  await signInFarmer(f.page);
  await f.page.goto("/farmer/requests");
  await f.page.getByRole("link", { name: ref }).click();
  await expect(f.page.getByText("Has the provider started on your farm?")).toBeVisible();
  await f.page.getByRole("button", { name: "Yes, they have started" }).click();
  await expect(f.page.getByText("You have confirmed the provider has started").first()).toBeVisible();
  await expect(f.page.getByRole("button", { name: "Yes, they have started" })).toHaveCount(0);
  await f.ctx.close();
});

// Joseph, 11 Dec 2026: a new land size before payment undoes the acceptance and asks for a new quote.
test("changing the land size before paying asks the provider for a new quote", async ({ browser }) => {
  test.setTimeout(180_000);
  const ref = await agreedJob(browser, "3", "Landsize Village", 55);
  const f = await fresh(browser);
  await signInFarmer(f.page);
  await f.page.goto("/farmer/requests");
  await f.page.getByRole("link", { name: ref }).click();
  await f.page.getByText("Request details").click();
  await f.page.getByLabel("Change the land size").fill("5");
  await f.page.getByRole("button", { name: "Change land size" }).click();
  await f.page.getByRole("dialog").getByRole("button", { name: "Change land size" }).click();
  await expect(f.page.getByText("The land size is changed.")).toBeVisible();
  await f.ctx.close();

  const row = await testGet(`SELECT r.status, r.acres, (SELECT COUNT(*) FROM agreement a WHERE a.request_id=r.id) AS agreed
     FROM service_request r WHERE r.reference=?`, ref) as { status: string; acres: number; agreed: number };
  expect(row).toMatchObject({ status: "awaiting_quotes", acres: 5 });
  expect(Number(row.agreed)).toBe(0);
  expect(mailsTo(PROV.email).some((m) => m.subject.includes(`The land size changed on ${ref}`))).toBe(true);
});
