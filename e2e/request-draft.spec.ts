import { expect, test, type Page } from "@playwright/test";
import { confirmChecks, openForm, pickWork, workBox } from "./checks";

/**
 * A half-filled quick request is kept in the browser. A farmer who looks at the voice note and
 * comes back, or reloads, or closes the tab and returns, finds what they had typed still there
 * instead of an empty form.
 */

test.beforeEach(async ({ page }) => { await confirmChecks(page); });

async function fillFirstStep(page: Page) {
  await pickWork(page, "harvesting");
  await page.getByLabel("Land size").fill("12");
  await page.getByLabel("Crop", { exact: true }).fill("Cassava");
  await page.getByLabel("Moderate access").check();
  await page.getByLabel("Cleared").check();
  await page.getByLabel("Ready now").check();
}

async function expectFirstStepKept(page: Page) {
  await expect(workBox(page, "harvesting")).toBeChecked();
  await expect(page.getByLabel("Land size")).toHaveValue("12");
  // Crop only exists once the service is known, so this also proves the service was put back
  // in a way the form itself noticed, not merely written into the page.
  await expect(page.getByLabel("Crop", { exact: true })).toHaveValue("Cassava");
  await expect(page.getByLabel("Moderate access")).toBeChecked();
  await expect(page.getByLabel("Ready now")).toBeChecked();
}

test("looking at the voice note and coming back does not empty the form", async ({ page }) => {
  await page.goto("/request");
  await openForm(page);
  await fillFirstStep(page);

  await page.getByRole("tab", { name: "Send a voice note" }).click();
  await expect(page.getByRole("button", { name: "Start recording" })).toBeVisible();
  await page.getByRole("tab", { name: "Fill a form" }).click();

  await expectFirstStepKept(page);
});

test("the form survives a reload, and the second step's answers with it", async ({ page }) => {
  await page.goto("/request");
  await openForm(page);
  await fillFirstStep(page);
  await page.getByRole("button", { name: "Continue" }).click();

  await page.getByLabel("District").selectOption("Bombali");
  await page.getByLabel("Chiefdom").selectOption("Biriwa");
  await page.getByLabel("Village/town").fill("Makonteh");
  await page.getByLabel("Your name").fill("Sahr Konteh");

  // As if the tab had been closed and opened again.
  await page.goto("/request");
  await openForm(page);
  await expectFirstStepKept(page);

  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("District")).toHaveValue("Bombali");
  // The chiefdoms are only listed once the district is known, so this one matters most.
  await expect(page.getByLabel("Chiefdom")).toHaveValue("Biriwa");
  await expect(page.getByLabel("Village/town")).toHaveValue("Makonteh");
  await expect(page.getByLabel("Your name")).toHaveValue("Sahr Konteh");
});

test("a sent request is not kept, so the next one starts clean", async ({ page }) => {
  await page.goto("/request");
  await openForm(page);
  await fillFirstStep(page);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("District").selectOption("Bombali");
  await page.getByLabel("Chiefdom").selectOption("Biriwa");
  await page.getByLabel("Village/town").fill("Makonteh");
  await page.getByLabel("Preferred start date").fill(new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10));
  await page.getByLabel("Your name").fill("Sahr Konteh");
  await page.getByLabel("Your phone number").fill("076 555 414");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Send request" }).click();
  await page.waitForURL(/\/request\/track/);

  await page.goto("/request");
  await openForm(page);
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(page.getByLabel("Land size")).toHaveValue("");
});

/**
 * Karim's two draft bugs, as he reported them, on a phone: two services and hectares, through to
 * step two, then a refresh. Both came back wrong — ploughing dropped, hectares turned into acres.
 */
test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("two services, hectares and step two all survive a refresh", async ({ page }) => {
    await page.goto("/request");
    await openForm(page);
    await pickWork(page, "ploughing", "planting");
    await page.getByLabel("Land size").fill("2.5");
    await page.getByLabel("Unit").selectOption("hectares");
    // Planting asks which crop.
    if (await page.getByLabel("Crop").isVisible().catch(() => false)) await page.getByLabel("Crop").fill("Rice");
    // Whatever else this step asks for once those services are ticked.
    for (const radio of await page.locator("fieldset").filter({ has: page.locator("input[type=radio]") }).all()) {
      if (!(await radio.locator("input[type=radio]:checked").count())) await radio.locator("input[type=radio]").first().check();
    }
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("District").selectOption("Bombali");

    await page.reload();
    await openForm(page);
    await expect(workBox(page, "ploughing")).toBeChecked();
    await expect(workBox(page, "planting")).toBeChecked();
    await expect(page.getByLabel("Land size")).toHaveValue("2.5");
    await expect(page.getByLabel("Unit")).toHaveValue("hectares");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByLabel("District")).toHaveValue("Bombali");

    // Unticking one survives too: the saved list is what is ticked now, not everything ever ticked.
    await page.reload();
    await openForm(page);
    await workBox(page, "planting").uncheck();
    await page.reload();
    await openForm(page);
    await expect(workBox(page, "ploughing")).toBeChecked();
    await expect(workBox(page, "planting")).not.toBeChecked();
  });
});

// R-04 (Karim, 9 Dec 2026): after a step came back with an error, the service boxes showed empty
// while the heading still named the services and the form still sent them.
test("a validation error keeps every chosen service ticked, and what is sent matches", async ({ page }) => {
  await page.goto("/request");
  await openForm(page);
  await pickWork(page, "ploughing", "harvesting");
  await page.getByLabel("Land size").fill("2");
  await page.getByLabel("Crop", { exact: true }).fill("Rice");
  await page.getByLabel("Additional notes").fill("Low end of the field is wet");
  // Land access and clearance left out on purpose.
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".field__error").first()).toBeVisible();

  await expect(workBox(page, "ploughing")).toBeChecked();
  await expect(workBox(page, "harvesting")).toBeChecked();
  await expect(page.getByRole("heading", { name: "Ploughing, then harvesting service" })).toBeVisible();
  await expect(page.getByLabel("Land size")).toHaveValue("2");
  await expect(page.getByLabel("Crop", { exact: true })).toHaveValue("Rice");

  // A second error in a row changes nothing.
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".field__error").first()).toBeVisible();
  await expect(workBox(page, "ploughing")).toBeChecked();
  await expect(workBox(page, "harvesting")).toBeChecked();

  // Unticking one after an error is honoured everywhere: the heading and what is sent.
  await workBox(page, "ploughing").uncheck();
  await expect(page.getByRole("heading", { name: "Harvesting service" })).toBeVisible();
  await workBox(page, "ploughing").check();

  await page.getByLabel("Easy access").check();
  await page.getByLabel("Cleared").check();
  const ready = page.getByLabel("Ready now");
  if (await ready.count()) await ready.check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByLabel("District")).toBeVisible();
  // Step two carries exactly the two ticked services, in field order.
  expect(await page.locator('input[type="hidden"][name="services"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)))
    .toEqual(["ploughing", "harvesting"]);

  // An error on step two keeps them as well.
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".field__error").first()).toBeVisible();
  expect(await page.locator('input[type="hidden"][name="services"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)))
    .toEqual(["ploughing", "harvesting"]);

  await page.getByLabel("District").selectOption("Bombali");
  await page.getByLabel("Chiefdom").selectOption("Biriwa");
  await page.getByLabel("Village/town").fill("Makonteh");
  await page.getByLabel("Preferred start date").fill(new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10));
  await page.getByLabel("Your name").fill("Sahr Konteh");
  await page.getByLabel("Your phone number").fill("76 000 111");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Check your request" })).toBeVisible();

  // "Edit details" goes back to the first step with both still ticked.
  await page.getByRole("button", { name: "Edit details" }).click();
  await expect(workBox(page, "ploughing")).toBeChecked();
  await expect(workBox(page, "harvesting")).toBeChecked();
});
