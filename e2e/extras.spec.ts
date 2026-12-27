import { expect, test, type Page } from "./base";

const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test("every attack on the Break page is stopped", async ({ page }, info) => {
  await page.goto("/");
  await page.locator('a[href="/break"]').first().click();
  await page.getByRole("button", { name: "Launch all nine" }).click();
  await expect(page.getByText("9 of 9 stopped")).toBeVisible({ timeout: 45_000 });
  await page.getByText("See what was sent").first().click();
  await noOverflow(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${info.project.name}-break.png`, fullPage: true });
});

test("a party plan becomes one order with everyone's share", async ({ page }, info) => {
  const shot = (name: string) => process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${info.project.name}-${name}.png` }) : null;
  await page.goto("/");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByText("Everything", { exact: true }).click();
  await page.getByLabel("Delivery address").fill("12 MG Road, near the metro");
  // Scripts arrive late, as on a slow phone: a tap before that must not be lost.
  await page.route("**/_next/static/**/*.js", async (route) => { await new Promise((r) => setTimeout(r, 400)); await route.continue(); });
  await page.getByRole("button", { name: "Start ordering" }).click();
  await page.getByRole("button", { name: /Let Genie choose for all/ }).click();
  const party = page.getByRole("dialog");
  await party.getByLabel("Name of guest 1").fill("Asha");
  await party.getByLabel("Diet of Asha").selectOption("jain");
  await party.getByLabel("Name of guest 2").fill("Ravi");
  await party.locator("li", { has: page.getByLabel("Name of guest 2") }).locator("summary").click();
  await party.locator("li", { has: page.getByLabel("Name of guest 2") }).getByText("Peanut", { exact: true }).click();
  await shot("party-form");
  await party.getByLabel(/Budget for everyone/).fill("40");
  await party.getByRole("button", { name: "Feed all 3 of us" }).click();
  await expect(party.getByText(/cheapest safe order for all 3/)).toBeVisible();
  await party.getByLabel(/Budget for everyone/).fill("1500");
  await party.getByRole("button", { name: "Feed all 3 of us" }).click();
  await expect(party.getByRole("heading", { name: "Dinner is sorted" })).toBeVisible();
  await page.waitForTimeout(900);
  await shot("party-table");
  await party.getByRole("button", { name: "Use this plan" }).click();
  const bill = page.getByRole("dialog");
  await expect(bill.getByText("Who pays what")).toBeVisible();
  await expect(bill).toContainText("Asha");
  await expect(bill).toContainText("Ravi");
  await page.waitForTimeout(1200);
  await shot("party-bill");
  await bill.getByRole("button", { name: /^Place order for/ }).click();
  await expect(page.getByText(/is placed/)).toBeVisible();
  await noOverflow(page);
});

/** A stand-in microphone and voice. The microphone hears Genie too, as a real one on speaker would. */
async function fakeCall(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.spoken = []; w.openWhileSpeaking = 0; w.mic = null; w.speaking = false;
    w.SpeechRecognition = w.webkitSpeechRecognition = class {
      onresult: any; onend: any;
      start() { if (w.speaking) w.openWhileSpeaking++; w.mic = this; }
      stop() { if (w.mic === this) w.mic = null; setTimeout(() => this.onend(), 0); }
      hear(text: string) { w.mic = null; this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] }); this.onend(); }
    };
    let queue: any[] = [];
    Object.defineProperty(window.speechSynthesis, "speaking", { get: () => queue.length > 0 });
    window.speechSynthesis.cancel = () => { queue = []; w.speaking = false; };
    const run = () => {
      const u = queue[0]; if (!u) { w.speaking = false; return; }
      w.speaking = true; w.spoken.push(u.text); w.mic?.hear("yes, order it");
      setTimeout(() => { if (queue[0] !== u) return; queue.shift(); w.speaking = queue.length > 0; u.onend?.(); run(); }, w.slow ?? 60);
    };
    window.speechSynthesis.speak = (u) => { queue.push(u); if (queue.length === 1) run(); };
  });
}

test("an order can be made on a call, and Genie never answers itself", async ({ page }, info) => {
  const shot = (name: string) => process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${info.project.name}-${name}.png` }) : null;
  await fakeCall(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByText("Everything", { exact: true }).click();
  await page.getByLabel("Delivery address").fill("12 MG Road, near the metro");
  await page.getByRole("button", { name: "Start ordering" }).click();
  await expect(page.getByRole("heading", { name: "What are you hungry for?" })).toBeVisible();
  await page.request.post("/api/cart", { data: { dishId: "D0001" } }); // no model needed here
  await page.reload();
  await page.getByRole("button", { name: /^Call Genie/ }).first().click();
  const call = page.getByRole("dialog", { name: "Call with Genie" });
  const hear = async (text: string) => {
    await expect.poll(() => page.evaluate(() => Boolean((window as any).mic))).toBe(true);
    await page.evaluate((t) => (window as any).mic.hear(t), text);
  };
  await expect(call.getByRole("status")).toHaveText("Listening");
  await shot("call-listening");

  await call.getByRole("button", { name: "Mute" }).click();
  await expect(call.getByRole("status")).toHaveText("You are muted");
  expect(await page.evaluate(() => (window as any).mic)).toBeNull();
  await call.getByRole("button", { name: "Unmute" }).click();

  await hear("checkout");
  await expect(call.locator(".call-bill")).toContainText("₹343");
  await expect.poll(() => page.evaluate(() => (window as any).spoken.join(" "))).toContain("Total 343 rupees");
  await shot("call-bill");
  await hear("yes but make it two"); // not a plain yes
  await expect(call.getByRole("status")).toHaveText("Listening", { timeout: 20_000 });
  expect((await (await page.request.get("/api/orders")).json()).orders ?? []).toHaveLength(0);

  await hear("checkout");
  await expect(call.locator(".call-bill")).toBeVisible();
  await expect(call.getByRole("status")).toHaveText("Listening"); // the bill has been read out
  await page.evaluate(() => { (window as any).slow = 4000; });
  await hear("yes");
  await expect(call.getByRole("status")).toHaveText("Tap the lamp to interrupt", { timeout: 20_000 });
  await call.getByRole("button", { name: "Interrupt Genie" }).click();
  await expect(call.getByRole("status")).toHaveText("Listening");
  await call.getByRole("button", { name: "Hang up" }).click();
  await expect(page.getByText(/is placed/)).toBeVisible();
  expect(await page.evaluate(() => (window as any).openWhileSpeaking)).toBe(0);
  expect(await page.evaluate(() => (window as any).mic)).toBeNull();
});

// Needs a server with a Google key set, even a fake one, because the button is hidden without it. The answer is faked here.
test("a photo becomes a normal, safe search", async ({ page }, info) => {
  test.skip(!process.env.SNAP, "set SNAP=1 against a server with a Google key");
  let sent = 0;
  await page.route("**/api/snap", async (r) => { sent = r.request().postDataBuffer()?.length ?? 0; await r.fulfill({ json: { kind: "dish", name: "Masala Dosa" } }); });
  await page.goto("/");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByLabel("Delivery address").fill("12 MG Road, near the metro");
  await page.getByRole("button", { name: "Start ordering" }).click();
  await expect(page.getByRole("button", { name: "Find a dish from a photo" })).toBeVisible();
  if (process.env.SHOTS) { await page.waitForTimeout(900); await page.screenshot({ path: `${process.env.SHOTS}/${info.project.name}-welcome.png` }); }
  await page.getByLabel("Photo of a dish").setInputFiles(process.env.SNAP!);
  await expect(page.locator(".bubble.user")).toHaveText("Show me Masala Dosa");
  await expect(page.getByRole("button", { name: /^Add .* from / }).first()).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("Your photo looks like Masala Dosa")).toBeVisible();
  expect((await (await page.request.get("/api/cart")).json()).items).toHaveLength(0);
  expect(sent).toBeGreaterThan(1000);
  expect(sent).toBeLessThan(1_500_000);
  await noOverflow(page);
});

test("the natural voice speaks when there is one, and the browser voice when it fails", async ({ page }) => {
  test.skip(!process.env.SNAP, "set SNAP=1 against a server with a Google key");
  await fakeCall(page);
  await page.addInitScript(() => { (window as any).played = 0; HTMLMediaElement.prototype.play = async function () { (window as any).played++; setTimeout(() => this.onended?.(new Event("ended")), 60); }; });
  let works = true;
  const asked: string[] = [];
  await page.route("**/api/speak", (r) => { asked.push(r.request().postDataJSON().text); return works ? r.fulfill({ contentType: "audio/wav", body: "RIFF" }) : r.fulfill({ status: 204 }); });
  await page.goto("/");
  await page.getByRole("button", { name: "Try as a guest" }).click();
  await page.getByLabel("Delivery address").fill("12 MG Road, near the metro");
  await page.getByRole("button", { name: "Start ordering" }).click();
  await page.getByRole("button", { name: /^Call Genie/ }).first().click();
  const status = page.getByRole("dialog", { name: "Call with Genie" }).getByRole("status");
  await expect(status).toHaveText("Listening");
  expect(asked[0]).toContain("Genie here");
  expect(await page.evaluate(() => [(window as any).played, (window as any).spoken.length])).toEqual([1, 0]);
  works = false;
  await page.evaluate(() => (window as any).mic.hear("something nice"));
  await expect.poll(() => page.evaluate(() => (window as any).spoken.join(" "))).toContain("What are you in the mood for");
  await expect(status).toHaveText("Listening");
  expect(await page.evaluate(() => (window as any).openWhileSpeaking)).toBe(0);
});
