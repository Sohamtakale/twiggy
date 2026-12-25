import { expect, test } from "./base";

test("the address has to be a real place that Twiggy delivers to", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  const box = page.getByLabel("Delivery address");
  const go = page.getByRole("button", { name: "Start ordering" });
  const problem = page.locator(".where .error");
  await expect(page.locator(".map .map-pin")).toBeVisible();

  await box.fill("baramati"); // not picked from the list, just typed
  await go.click();
  await expect(problem).toContainText("Baramati is outside our delivery area");
  await box.fill("qwerty asdf");
  await go.click();
  await expect(problem).toContainText("couldn't find that address");

  await box.fill("bandra");
  await page.getByRole("button", { name: /Bandra West/ }).click();
  await expect(page.getByRole("radio", { name: "Mumbai" })).toBeChecked();
  await expect(problem).toHaveCount(0);
  await expect(page.locator(".map.pinned")).toBeVisible();

  await page.getByText("Bengaluru", { exact: true }).click();
  await expect(box).toHaveValue("");
  await page.locator(".map").click({ position: { x: 120, y: 90 } });
  await expect(box).toHaveValue(/8th Main Road/);
  await page.getByLabel("Flat, floor or landmark").fill("Flat 4B");
  await go.click();
  await expect(page.getByRole("heading", { name: "What are you hungry for?" })).toBeVisible();
  const { profile } = await (await page.request.get("/api/profile")).json();
  expect(profile.addressLine).toMatch(/^Flat 4B, 8th Main Road, .*Bengaluru/);
  expect(Math.abs(profile.lat - 12.9716) + Math.abs(profile.lng - 77.5946)).toBeGreaterThan(0.001);
});

test("nothing chosen on a slow page is lost", async ({ page }) => {
  await page.goto("/");
  await page.route("**/_next/static/**/*.js", async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByText("Peanut", { exact: true }).click();
  await page.getByLabel("Delivery address").fill("12 MG Road, near the metro");
  await page.getByRole("button", { name: "Start ordering" }).click();
  await expect(page.getByRole("heading", { name: "What are you hungry for?" })).toBeVisible({ timeout: 15_000 });
  expect((await (await page.request.get("/api/profile")).json()).profile.allergens).toEqual(["peanut"]);
});

test("a budget can be picked or typed, and is saved", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByRole("button", { name: "₹500", exact: true }).click();
  await expect(page.getByLabel("Another budget in rupees")).toHaveValue("500");
  await page.getByLabel("Another budget in rupees").fill("955");
  await page.getByLabel("Delivery address").fill("12 MG Road, near the metro");
  await page.getByRole("button", { name: "Start ordering" }).click();
  await expect(page.getByRole("heading", { name: "What are you hungry for?" })).toBeVisible();
  expect((await (await page.request.get("/api/profile")).json()).profile.budget).toBe(955);
});

test("a far town is still refused when the main map search is down, and a street is not", async ({ page, context }) => {
  await context.route("https://photon.komoot.io/**", (r) => r.abort());
  await page.goto("/");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByLabel("Delivery address").fill("baramati");
  await page.getByRole("button", { name: "Start ordering" }).click();
  await expect(page.locator(".where .error")).toContainText("Baramati is outside our delivery area");
  await page.getByLabel("Delivery address").fill("7 Church Street");
  await page.getByRole("button", { name: "Start ordering" }).click();
  await expect(page.getByRole("heading", { name: "What are you hungry for?" })).toBeVisible();
});
