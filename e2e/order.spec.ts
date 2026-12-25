import { expect, test } from "./base";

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
  await expect(page.getByRole("heading", { name: "What are you hungry for?" })).toBeVisible();
  await shot("2b-welcome");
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

test("a spoken message is sent and the reply is read out", async ({ page }) => {
  // Stands in for the browser's speech engine, which needs a real microphone.
  await page.addInitScript(() => {
    const w = window as any;
    w.SpeechRecognition = w.webkitSpeechRecognition = class { start() { setTimeout(() => {
      this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "something nice" }], { isFinal: true })] }); this.onend(); }, 50); } stop() {} onresult: any; onend: any; };
    w.spoken = [];
    window.speechSynthesis.speak = (u) => { w.spoken.push(u.text); };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByLabel("Delivery address").fill("12 MG Road, near the metro");
  await page.getByRole("button", { name: "Start ordering" }).click();
  await page.getByRole("button", { name: "Speak your order" }).click();
  await expect(page.locator(".bubble.user")).toHaveText("something nice");
  await expect(page.getByText("What are you in the mood for")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).spoken.join())).toContain("What are you in the mood for");
});

test("a friend joins by link, and the host sees their dish", async ({ page, browser }, info) => {
  const shot = (p: typeof page, name: string) => process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${info.project.name}-${name}.png` }) : null;
  await page.goto("/");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByText("Everything", { exact: true }).click();
  await page.getByLabel("Delivery address").fill("12 MG Road, near the metro");
  await page.getByRole("button", { name: "Start ordering" }).click();
  await expect(page.getByRole("heading", { name: "What are you hungry for?" })).toBeVisible();
  expect((await page.request.post("/api/cart", { data: { dishId: "D0001" } })).ok()).toBe(true); // no model needed here
  await page.reload();
  const cart = page.getByRole("button", { name: /^Cart: / });
  if (await cart.isVisible()) await cart.click();
  await page.getByRole("button", { name: "Order with friends" }).click();
  const link = await page.getByLabel("Group order link").inputValue();

  const friend = await (await browser.newContext({ viewport: page.viewportSize() })).newPage();
  await friend.goto(link);
  await friend.getByLabel("Your name").fill("Asha");
  await friend.getByText("Peanut", { exact: true }).click();
  await shot(friend, "6-join");
  await friend.getByRole("button", { name: "See the menu" }).click();
  await expect(friend.getByText(/contains peanut/).first()).toBeVisible();
  await friend.getByRole("button", { name: /^Add / }).first().click();
  await expect(friend.getByRole("button", { name: /^One more / })).toBeVisible();
  await shot(friend, "7-group-menu");
  expect(await friend.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  await expect(page.locator(".people")).toContainText("Asha 1 ×", { timeout: 15_000 }); // arrives without a reload
  await shot(page, "8-host");
  await page.getByRole("button", { name: "Review order" }).click();
  await page.getByRole("button", { name: /^Place order for/ }).click();
  await expect(friend.getByRole("heading", { name: "Your friend placed the order" })).toBeVisible({ timeout: 15_000 });
});

test("a returning guest orders again, and a changed cart takes the old bill away", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByText("Everything", { exact: true }).click();
  await page.getByLabel("Delivery address").fill("12 MG Road, near the metro");
  await page.getByRole("button", { name: "Start ordering" }).click();
  await expect(page.getByRole("heading", { name: "What are you hungry for?" })).toBeVisible();
  await page.request.post("/api/cart", { data: { dishId: "D0001" } });
  await page.reload();
  const cart = page.getByRole("button", { name: /^Cart: / });
  const openCart = async () => { if (await cart.isVisible()) await cart.click(); };
  await openCart();
  await page.getByRole("button", { name: "Review order" }).click();
  await page.getByRole("button", { name: /^Place order for/ }).click();
  await expect(page.getByText(/is placed/)).toBeVisible();
  await expect(page.getByText(/min away/)).toBeVisible();

  await page.goto("/profile");
  await page.locator(".orders summary").first().click();
  await expect(page.locator(".orders .ticket-line")).toContainText("Mysore Masala Dosa");
  await page.getByRole("button", { name: "Order again" }).click();
  await page.waitForURL(/\/chat/);
  await expect(page.getByRole("dialog")).toContainText("₹343");
  await page.getByRole("button", { name: "Change something" }).click();
  await expect(page.getByRole("button", { name: "Place order for ₹343" })).toBeVisible();
  await openCart();
  await page.getByRole("button", { name: /^One more / }).click();
  await expect(page.getByRole("button", { name: /^Place order for/ })).toHaveCount(0);

  await page.context().clearCookies();
  await page.getByRole("button", { name: "Review order" }).click();
  await expect(page.getByText("You were signed out")).toBeVisible();
  await page.goto("/no-such-page");
  await expect(page.getByRole("heading", { name: "This plate is empty" })).toBeVisible();
});
