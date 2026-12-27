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

test("friends join a group by link, add dishes from any restaurant, and one yes orders them all", async ({ page, browser }, info) => {
  const shot = (p: typeof page, name: string) => process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${info.project.name}-${name}.png` }) : null;
  const phone = info.project.name === "phone";
  const fits = async (p: typeof page) => expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.goto("/");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByText("Everything", { exact: true }).click();
  await page.getByLabel("Delivery address").fill("12 MG Road, near the metro");
  await page.getByRole("button", { name: "Start ordering" }).click();
  await expect(page.getByRole("heading", { name: "What are you hungry for?" })).toBeVisible();
  await fits(page);
  await page.waitForTimeout(900); // the page fades in
  await shot(page, "6-start");
  await page.getByRole("banner").getByRole("button", { name: "Order with friends" }).click(); // nothing in the cart yet
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name of guest 1").fill("Asha");
  await dialog.getByLabel("Diet of Asha").selectOption("veg");
  await shot(page, "6-create");
  await dialog.getByRole("button", { name: "Create group and get the link" }).click();
  await expect(dialog.getByRole("heading", { name: "Your group is ready" })).toBeVisible();
  const link = await dialog.getByLabel("Group order link").inputValue();
  await shot(page, "6-invite");
  await fits(page);
  await dialog.getByRole("button", { name: "Close" }).click();
  if (phone) await page.getByRole("button", { name: "Group cart is empty" }).click();

  const join = async (name: string, diet: string, allergy?: string) => {
    const p = await (await browser.newContext({ viewport: page.viewportSize() })).newPage();
    await p.goto(link);
    if (name === "Asha") await p.getByText(name, { exact: true }).click(); // the host kept a seat for her
    else await p.getByLabel("Your name").fill(name);
    await p.getByText(diet, { exact: true }).click();
    if (allergy) await p.getByText(allergy, { exact: true }).click();
    if (name === "Asha") await shot(p, "6-join");
    await p.getByRole("button", { name: "Join the order" }).click();
    await expect(p.getByRole("heading", { name: `Hi ${name}, what would you like?` })).toBeVisible();
    return p;
  };
  const asha = await join("Asha", "Vegetarian", "Peanut");
  await shot(asha, "7-friend-welcome");

  // Asha asks Genie. With a model it adds the dosa itself. Without one it offers cards to tap.
  await asha.getByLabel("Message Genie").fill("masala dosa");
  await asha.getByRole("button", { name: "Send" }).click();
  const card = asha.getByRole("button", { name: /^Add .*Dosa.* from / }).first();
  const added = asha.getByText(/in the group cart\. Your share is ₹/);
  await expect(card.or(added).first()).toBeVisible({ timeout: 40_000 });
  if (!await added.isVisible()) await card.click();
  await expect(added).toBeVisible({ timeout: 40_000 });
  await expect(asha.getByRole("button", { name: /Place order|Review order/ })).toHaveCount(0);
  await shot(asha, "7-friend-chat");
  await fits(asha);

  // Ravi uses the menus. He sees every restaurant, not only Asha's.
  const ravi = await join("Ravi", "Everything");
  await ravi.locator(".welcome").getByRole("button", { name: "Browse all menus" }).click();
  const menu = ravi.getByRole("dialog");
  const covers = menu.getByRole("button", { name: /^Open the menu of / });
  await expect.poll(() => covers.count()).toBeGreaterThan(5);
  await shot(ravi, "7-friend-rack");
  const taken = await asha.locator(".cart .people small").allInnerTexts();
  const names = await covers.evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")!.replace(/^Open the menu of (.*?),.*/, "$1")));
  await covers.nth(names.findIndex((n) => !taken.some((t) => t.includes(n)))).click();
  await menu.locator(".entry:not(.blocked)").first().click();
  await menu.getByRole("button", { name: /^Add / }).first().click();
  await expect(menu.getByText(/^Your share/)).toBeVisible();
  await shot(ravi, "7-friend-menu");
  await menu.getByRole("button", { name: "Done" }).click();
  if (phone) await ravi.getByRole("button", { name: /^Group cart: / }).click();
  await expect(ravi.locator(".people > li", { hasText: "Asha" })).toContainText("1 ×");
  await expect(ravi.locator(".people > li", { hasText: "Ravi" })).toContainText("You");
  await ravi.waitForTimeout(400);
  await shot(ravi, "8-friend-cart");
  await fits(ravi);

  // A third friend opens the link in Ravi's browser. They get their own seat, and Ravi's tab stays his.
  const third = await ravi.context().newPage();
  await third.goto(link);
  await expect(third.getByRole("button", { name: "Continue as Ravi" })).toBeVisible();
  await shot(third, "8-same-browser");
  await third.getByLabel("Your name").fill("Meera");
  await third.getByRole("button", { name: "Join the order" }).click();
  await expect(third.getByRole("heading", { name: "Hi Meera, what would you like?" })).toBeVisible();
  await ravi.reload();
  await expect(ravi.getByRole("heading", { name: "Hi Ravi, what would you like?" })).toBeVisible();
  await fits(third);
  await third.getByRole("button", { name: "Not Meera?" }).click();
  await expect(third.getByRole("button", { name: "Continue as Meera" })).toBeVisible();

  // The host sees both without a reload, and is the only one who can order.
  const people = page.locator(".people > li");
  await expect(people.filter({ hasText: "Asha" })).toContainText("1 ×", { timeout: 15_000 });
  await expect(people.filter({ hasText: "Ravi" })).toContainText("1 ×", { timeout: 15_000 });
  await shot(page, "8-host");
  await fits(page);
  await expect(people.filter({ hasText: "Ravi" }).getByRole("button", { name: /^Remove / })).toBeVisible();
  await page.getByRole("button", { name: "Review order" }).click();
  await expect(page.getByRole("dialog").getByText("Who pays what")).toBeVisible();
  await expect(page.getByRole("dialog").getByText(/One yes places 2 orders/)).toBeVisible();
  await page.waitForTimeout(2500);
  await shot(page, "8-host-bill");
  await page.getByRole("button", { name: /^Place order for/ }).click();
  await expect(page.getByRole("region", { name: /^Order from / })).toHaveCount(2);
  await expect(asha.getByRole("heading", { name: "Your friend placed the order" })).toBeVisible({ timeout: 15_000 });
  await expect(asha.getByText("Who ordered what")).toBeVisible();
  await expect(asha.locator(".ticket")).toHaveCount(2);
  await shot(asha, "9-friend-ordered");

  // Someone who opens the link too late is told what to do.
  const late = await (await browser.newContext({ viewport: page.viewportSize() })).newPage();
  await late.goto(link);
  await expect(late.getByText(/can't take any more dishes\. Ask your friend to start a new group/)).toBeVisible();
  await shot(late, "9-late");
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
