import { expect, test, type Browser, type Page } from "@playwright/test";

const stamp = Date.now().toString(36).slice(-5);

async function newPlayer(browser: Browser, username: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/login");
  await page.getByRole("button", { name: "Create account" }).first().click();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.locator("form").getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
  return page;
}

async function buildCharacter(page: Page, name: string) {
  await page.goto("/characters/new");
  await page.getByLabel("Name", { exact: true }).fill(name);
  const next = () => page.getByRole("button", { name: "Next", exact: true }).click();
  await next(); // -> ancestry (Human, bonuses preset)
  await next(); // -> class (Warrior)
  await next(); // -> ability scores (default spread spends all 27)
  await expect(page.getByText("0 points left")).toBeVisible();
  // The point-buy UI refuses to go past the budget.
  await expect(page.getByRole("button", { name: "Raise Strength" })).toBeDisabled();
  await next(); // -> skills
  for (let i = 0; i < 12; i++) {
    const btn = page.locator('button[aria-pressed="false"]:not([disabled])').filter({ hasText: /\((Str|Dex|Con|Int|Wis|Cha)\)/ }).first();
    if ((await btn.count()) === 0) break;
    await btn.click();
  }
  await next(); // -> abilities & gear
  for (let i = 0; i < 2; i++) await page.locator('button[aria-pressed="false"]:not([disabled])').filter({ hasText: /Focus|At will/ }).first().click();
  await next(); // -> story
  await page.getByLabel("Backstory").fill(`${name} grew up on the docks.`);
  await page.getByRole("button", { name: "Create character" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByText("Level 1 Human Warrior")).toBeVisible();
}

test("host and two players create, join by code, and play a turn", async ({ browser }) => {
  const host = await newPlayer(browser, `host_${stamp}`);
  const p1 = await newPlayer(browser, `aria_${stamp}`);
  const p2 = await newPlayer(browser, `borin_${stamp}`);

  await buildCharacter(p1, "Aria");
  await buildCharacter(p2, "Borin");

  // Host creates a campaign; the (offline) GM writes the adventure.
  await host.goto("/campaigns/new");
  await host.getByLabel("Campaign name").fill("Hollowmere");
  await host.getByRole("button", { name: "Create campaign" }).click();
  await expect(host.getByRole("heading", { name: "Hollowmere" })).toBeVisible();
  const code = (await host.getByTitle("Copy code").textContent())!.trim();
  expect(code).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/);

  // Players join with the code.
  for (const [page, name] of [
    [p1, "Aria"],
    [p2, "Borin"],
  ] as const) {
    await page.goto("/join");
    await page.getByLabel("Join code").fill(code.toLowerCase().replace("-", " "));
    await page.getByRole("button", { name: "Find" }).click();
    await expect(page.getByRole("heading", { name: "Hollowmere" })).toBeVisible();
    await page.getByRole("button", { name: new RegExp(name) }).click();
    await page.getByRole("button", { name: "Join campaign" }).click();
    await expect(page.getByRole("heading", { name: "Hollowmere" })).toBeVisible();
  }

  // Host opens the first session; everyone takes a seat.
  await host.reload();
  await expect(host.getByText("Aria").first()).toBeVisible();
  await host.getByRole("button", { name: "Start the first session" }).click();
  await expect(host).toHaveURL(/\/play\//);
  const playUrl = host.url();
  await p1.goto(playUrl);
  await p2.goto(playUrl);
  await expect(p1.getByText("Gathering the party")).toBeVisible();

  await host.getByRole("button", { name: "Begin the adventure" }).click();
  for (const page of [host, p1, p2]) await expect(page.getByText(/The world waits for the party's next move/)).toBeVisible();

  // Both players act and mark ready.
  await p1.getByLabel("Your action").fill("I search the docks for tracks.");
  await p1.getByRole("button", { name: "Ready" }).click();
  await p2.getByLabel("Your action").fill("I keep watch by the gate.");
  await p2.getByRole("button", { name: "Ready" }).click();

  // The GM asks for a roll; whoever is asked clicks the die. The server rolls.
  const rollBtn = (page: Page) => page.getByRole("button", { name: /Roll d20/ });
  await expect.poll(async () => (await rollBtn(p1).isVisible()) || (await rollBtn(p2).isVisible())).toBe(true);
  const roller = (await rollBtn(p1).isVisible()) ? p1 : p2;
  await rollBtn(roller).click();

  for (const page of [host, p1, p2]) {
    await expect(page.getByText(/rolled \d+[+-]\d+ = \d+ vs DC 12/)).toBeVisible();
    await expect(page.getByText(/The dice have spoken/)).toBeVisible();
  }
  // Everyone sees both players' declared actions.
  await expect(host.getByText("I search the docks for tracks.")).toBeVisible();
  await expect(p1.getByText("I keep watch by the gate.")).toBeVisible();
  // Actions were cleared after the GM used them.
  await expect(p1.getByLabel("Your action")).toHaveValue("");

  // The host can rewind the turn.
  await host.getByRole("tab", { name: "Host" }).click();
  host.once("dialog", (d) => d.accept());
  await host.getByRole("button", { name: "Undo last turn" }).click();
  await expect(p1.getByText(/The dice have spoken/)).toHaveCount(0);
  await expect(p1.getByLabel("Your action")).toHaveValue("I search the docks for tracks.");

  // Table chat never goes to the GM but everyone sees it.
  await p2.getByRole("button", { name: "Table chat" }).click();
  await p2.getByPlaceholder(/Talk to the table/).fill("brb snacks");
  await p2.getByRole("button", { name: "Send" }).click();
  await expect(p1.getByText("brb snacks")).toBeVisible();

  // Pause keeps everything; the session page says so.
  await host.getByRole("button", { name: "Pause" }).click();
  await expect(p1.getByText("Paused. Everything is saved.")).toBeVisible();
});
