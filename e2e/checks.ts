import type { Locator, Page } from "@playwright/test";

/**
 * Forms read the answers back in a "Check before sending" window and send only once it is
 * confirmed. Most tests are about what happens after sending, so this confirms it for them as
 * soon as it opens, from inside the page: a test that next reads an email rather than the page
 * would otherwise wait for a send that never happens. The window itself is tested on its own,
 * in a page without this, in requests.spec.ts.
 */
export const AUTO_CONFIRM = () => {
  const confirm = (dialog: Element) => {
    const buttons = dialog.querySelectorAll<HTMLButtonElement>(".request-card__actions .button");
    buttons[buttons.length - 1]?.click();
  };
  new MutationObserver((changes) => {
    for (const c of changes) {
      const el = c.target as Element;
      if (c.attributeName === "open" && el.matches?.("dialog.check-first[open]")) setTimeout(() => confirm(el), 0);
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ["open"] });
};

export async function confirmChecks(page: Page): Promise<Page> {
  await page.addInitScript(AUTO_CONFIRM);
  return page;
}

const PDF = { name: "registration.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n") };

export type MachineSpec = {
  /** The "What machine is it?" choice: tractor, harvester, implement and so on. */
  family: string;
  /** Picks the "Which type?" option by its text; the first one when left out. */
  type?: RegExp;
  brand: string;
  model: string;
  /** Service labels to tick, e.g. "Ploughing". */
  services: string[];
};

/** What ploughing needs: a tractor and a plough to hitch to it. */
export const PLOUGHING_KIT: MachineSpec[] = [
  { family: "tractor", brand: "Green", model: "Tractor", services: ["Ploughing"] },
  { family: "implement", type: /plough/i, brand: "Shared", model: "Plough", services: ["Ploughing"] },
];

/**
 * Add machine, through its three steps, from whichever screen shows the button (setup step two,
 * or the equipment register). Every required specification is filled with a value that lets a
 * tractor and its implement pair: a big enough tractor, a small enough implement, and the first
 * option of any choice on both.
 */
export async function addMachine(page: Page, m: MachineSpec): Promise<void> {
  // Implements are equipment, a list of their own with its own button (8 Dec 2026). On the
  // register that button is on the Equipment tab; on setup it has its own section.
  const equipment = m.family === "implement";
  const title = equipment ? "Add equipment" : "Add machine";
  const tab = page.getByRole("tab", { name: equipment ? "Equipment" : "Machines", exact: true });
  if (await tab.count()) await tab.click();
  await page.getByRole("button", { name: title }).first().click();
  const d = page.getByRole("dialog", { name: title });
  if (!equipment) await d.locator("select[name=machineFamily]").selectOption(m.family);
  const type = d.locator("select[name=machineType]");
  const options = await type.locator("option").evaluateAll((os) => os.map((o) => ({ v: (o as HTMLOptionElement).value, t: o.textContent ?? "" })));
  const pick = options.find((o) => o.v && (!m.type || m.type.test(o.t))) ?? options.find((o) => o.v);
  await type.selectOption(pick!.v);
  await d.locator("[name=brand]").fill(m.brand);
  await d.locator("[name=model]").fill(m.model);
  await d.locator("[name=identifier]").fill(`${m.brand}-${m.model}-${Date.now()}`.replace(/\s+/g, ""));
  const own = d.locator("select[name=ownership]");
  if (await own.count()) await own.selectOption("owned");
  await d.getByRole("button", { name: "Continue" }).click();
  for (const s of m.services) await d.getByRole("checkbox", { name: s, exact: true }).check();
  for (const field of await d.locator(".asset-specs > .field").all()) {
    const label = (await field.locator("label").textContent()) ?? "";
    if (!label.includes("(required)")) continue;
    const select = field.locator("select");
    if (await select.count()) {
      const first = await select.locator("option").nth(1).getAttribute("value");
      await select.selectOption(first!);
    } else {
      await field.locator("input").fill(/minimum|needs|required power/i.test(label) ? "30" : /horsepower|power/i.test(label) ? "120" : "3");
    }
  }
  await d.getByRole("button", { name: "Continue" }).click();
  await d.getByRole("button", { name: title }).click();
  await d.waitFor({ state: "detached", timeout: 15000 });
}

/**
 * Everything a provider application needs, on the two-step setup screen as it is now: step one
 * (business type, the person in charge, the office, the registration document), then step two
 * (machines, districts, services, terms, payout account). Stops short of "Submit for review", so
 * a test can look at the page first. Safe to run twice.
 */
export async function completeApplication(page: Page, opts: {
  district?: string; town?: string; machines?: MachineSpec[]; services?: string[];
} = {}): Promise<void> {
  const { district = "Bombali", town = "Makeni", machines = PLOUGHING_KIT, services = ["ploughing"] } = opts;
  // Step one. A test may arrive on step two (after a refusal); Back takes it to the start.
  const back = page.getByRole("button", { name: "Back" });
  if (await back.isVisible().catch(() => false)) await back.click();
  const slot = page.locator(".doc-slot").filter({ hasText: "Business registration" });
  if ((await slot.locator(".doc-list a").count()) === 0) {
    await slot.locator("input[type=file]").setInputFiles(PDF);
    await slot.locator(".doc-list a").first().waitFor();
  }
  await page.locator("select[name=businessType]").selectOption("individual");
  await page.locator("[name=authorisedName]").fill("Test Owner");
  await page.locator("[name=authorisedRole]").fill("Owner");
  await page.locator("select[name=district]").selectOption(district);
  if (!(await page.locator("[name=town]").inputValue())) await page.locator("[name=town]").fill(town);
  if (!(await page.locator("[name=officeAddress]").inputValue())) await page.locator("[name=officeAddress]").fill("12 Main Road");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("heading", { name: "What you do" }).waitFor();

  // Step two.
  if (await page.getByText("No machines added yet.").isVisible().catch(() => false)) {
    for (const m of machines) await addMachine(page, m);
  }
  // Requests only reach a district Sagora has opened; an office elsewhere works in the first one.
  const working = page.locator(`input[name=operatingDistricts][value="${district}"]`);
  await ((await working.count()) ? working : page.locator("input[name=operatingDistricts]").first()).check();
  for (const s of services) await page.locator(`input[name=services][value="${s}"]`).check();
  await page.locator("select[name=pricingBasis]").selectOption("per_acre");
  await page.locator("[name=includedCosts]").fill("Operator and fuel");
  await page.locator("[name=depositTerms]").fill("No deposit");
  await page.locator("[name=cancellationTerms]").fill("Full refund up to 2 days before");
  await addPayoutAccount(page);
}

/** completeApplication, then sent, and back on the waiting screen. */
export async function submitApplication(page: Page, opts: Parameters<typeof completeApplication>[1] = {}): Promise<void> {
  await completeApplication(page, opts);
  await page.getByRole("button", { name: "Submit for review" }).click();
  await page.getByRole("heading", { name: "Waiting for Sagora to review your business" }).waitFor({ timeout: 15000 });
}

/**
 * The account Sagora pays into, asked for before an application can be sent. Saved on its own
 * form in a window over the setup page; a bank account, so no code is texted. Does nothing when
 * one is already saved.
 */
export async function addPayoutAccount(page: Page): Promise<void> {
  const section = page.locator("#payout");
  if (await section.getByRole("link", { name: "Change" }).count()) return;
  await section.getByRole("link", { name: "Add payout account" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Bank account", { exact: true }).click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByLabel("Bank name").selectOption("Rokel Commercial Bank");
  await dialog.getByLabel("Account number").fill("0012345678");
  await dialog.getByRole("button", { name: "Save payout account" }).click();
  await page.getByText("Payout account saved.").waitFor();
}

/**
 * /request opens on "Send a voice note" when a transcription key is configured, so the form is
 * one tab away. Clicks that tab when it is there, and does nothing when it is not.
 */
export async function openForm(page: Page): Promise<void> {
  await showForm(page);
}

/** Clicks "Fill a form" until the form is showing: a click before the page is ready is lost. */
async function showForm(page: Page): Promise<void> {
  const tab = page.getByRole("tab", { name: "Fill a form" });
  const form = page.getByRole("group", { name: "What work do you need?" });
  for (let i = 0; i < 10; i++) {
    if (await form.isVisible().catch(() => false)) return;
    if (!(await tab.isVisible().catch(() => false))) {
      await page.waitForTimeout(300);
      continue;
    }
    if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
    await form.waitFor({ timeout: 2000 }).catch(() => {});
  }
}

/**
 * Picks the work a request is for.
 *
 * It used to be one `<select>`; since a request became a list of operations it is a tick box per
 * service, and several may be ticked for a package. Every spec asks through here so the next
 * change to that control is one edit rather than twenty.
 */
const WORK_LABEL: Record<string, string> = {
  ploughing: "Ploughing", harvesting: "Harvesting", planting: "Planting",
};

export async function pickWork(page: Page, ...services: string[]): Promise<void> {
  // The form may be one tab away, behind "Send a voice note".
  await showForm(page);
  for (const s of services) {
    await page.getByRole("checkbox", { name: WORK_LABEL[s] ?? s, exact: true }).check();
  }
}

/** Whether that work is currently ticked. */
export function workBox(page: Page, service: string) {
  return page.getByRole("checkbox", { name: WORK_LABEL[service] ?? service, exact: true });
}

/**
 * Sends a quote from the open request window, through the quote form's three steps: the price
 * (a daily rate times days, which adds up to the total), the machines and the operator, then the
 * condition check. `total` is split as one day at that rate unless `days` is given. The quote
 * form became three steps with commit c25ceac; every spec that quotes goes through here.
 */
export async function sendQuote(d: Locator, opts: { total?: string; rate?: string; days?: number; start: string; fuel?: boolean }): Promise<void> {
  const page = d.page();
  const tab = d.getByRole("tab", { name: "My quote" });
  if (await tab.isVisible().catch(() => false) && (await tab.getAttribute("aria-selected")) !== "true") await tab.click();
  if (opts.fuel !== false) await d.getByRole("checkbox", { name: "Fuel" }).check();
  const stages = d.getByLabel(/^Rate for one day/);
  if (await stages.count()) {
    // A package: every stage gets the same rate, one day each, a week apart.
    const n = await stages.count();
    for (let i = 0; i < n; i++) {
      await stages.nth(i).fill(opts.rate ?? opts.total ?? "500.00");
    }
  } else {
    await d.getByLabel("Your rate for one working day (Le)").fill(opts.rate ?? opts.total ?? "500.00");
    await d.getByLabel("Can start on").fill(opts.start);
    await d.getByLabel("Days to finish the work").fill(String(opts.days ?? 1));
  }
  await d.getByRole("button", { name: "Continue" }).click();
  const machines = d.locator("input[name=assetIds]");
  // Every machine offered: a service such as ploughing needs a tractor and the plough together.
  // Twice, because equipment is only listed once a machine it fits has been ticked.
  if (!(await d.locator("input[name=assetIds]:checked").count())) {
    for (let pass = 0; pass < 2; pass++) for (const m of await machines.all()) await m.check();
  }
  const operator = d.getByLabel("Operator who will do the work");
  if (!(await operator.inputValue())) await operator.selectOption({ index: 1 });
  await d.getByRole("button", { name: "Continue" }).click();
  await d.locator("input[name=confirmCapacity]").check();
  await d.getByRole("button", { name: /^(Send a quote|Replace quote)$/ }).click();
  const check = page.getByRole("dialog", { name: "Check your quote" });
  // Specs that run AUTO_CONFIRM have it confirmed already; the rest confirm here.
  if (await check.waitFor({ timeout: 2000 }).then(() => true, () => false)) {
    await check.getByRole("button", { name: /^(Send quote|Replace quote)$/ }).click({ timeout: 2000 }).catch(() => {});
  }
}
