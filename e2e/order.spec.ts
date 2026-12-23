import { expect, test } from "@playwright/test";

// Works with or without a model: when none is available Genie offers cards to tap.
test("a guest orders by chat and follows the delivery", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name: string) => process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${info.project.name}-${name}.png` }) : null;

  // Scripts arrive late, as on a slow phone, so typing starts before the page is interactive.
  await page.route("**/_next/static/**/*.js", async (route) => { await new Promise((r) => setTimeout(r, 400)); await route.continue(); });

  await page.goto("/");
  await shot("1-landing");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByText("Vegetarian", { exact: true }).click();
  await page.getByText("Peanut", { exact: true }).click();
  await page.getByLabel("Delivery address").fill("12 MG Road, near the metro");
  await shot("2-profile");
  await page.getByRole("button", { name: "Start ordering" }).click();

  const box = page.getByLabel("Message Genie");
  await box.fill("something nice");
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled(); // early typing is kept
  await box.press("Enter");
  await expect(page.getByText("What are you in the mood for")).toBeVisible();
  await shot("3-asks");

  await box.fill("masala dosa under 300");
  await box.press("Enter");
  const place = page.getByRole("button", { name: /^Place order for/ });
  const add = page.getByRole("button", { name: /^Add .* from / }).first();
  await expect(place.or(add).first()).toBeVisible({ timeout: 45_000 });
  if (!(await place.isVisible())) await add.click();
  await expect(place).toBeVisible();
  await shot("4-preview");

  await place.click();
  await expect(page.getByText(/is placed/)).toBeVisible();
  await expect(page.locator(".steps .now")).toHaveText("Placed");
  await expect(page.locator(".steps .now")).not.toHaveText("Placed", { timeout: 25_000 }); // pushed by the server
  await shot("5-tracking");
  await page.reload();
  await expect(page.getByText(/is placed/)).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("forms cannot be sent before the page is ready", async ({ browser }) => {
  // A plain browser submit would put the password in the address bar and the server logs.
  const page = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
  await page.goto(`${process.env.E2E_URL ?? "http://localhost:3000"}/login`);
  await page.getByLabel("Email").fill("someone@example.test");
  await page.getByLabel("Password").fill("not-a-real-password");
  await expect(page.locator("form button")).toBeDisabled();
  await page.getByLabel("Password").press("Enter");
  expect(page.url()).not.toContain("password");
});
