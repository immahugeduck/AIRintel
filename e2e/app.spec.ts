import { readFile } from "node:fs/promises";
import { expect, test as base, type Page } from "@playwright/test";
import { DEFAULT_CENTER, FakeBackend, type TestAircraft } from "./fake-backend";

const POLL_MS = 20_000;
const ACCOUNT_AREA = { latitude: 41, longitude: -88, radiusMi: 7 };
const NEAR: TestAircraft = { icao24: "0000a1", callsign: "TEST1", milesNorth: 1 };
const FAR: TestAircraft = { icao24: "0000a2", callsign: "TEST2", milesNorth: 5 };
const OUTSIDE: TestAircraft = { icao24: "0000a3", callsign: "TEST3", milesNorth: 12 };
const LEFT = { icao24: "0000b1", callsign: "TEST4", milesNorth: 2, minutesAgo: 55 };

/** Every test also fails on a page error, a security-policy block, an unexpected request or sideways scrolling. */
const test = base.extend<{ backend: FakeBackend }>({
  backend: async ({ page }, use) => {
    const backend = new FakeBackend();
    await backend.install(page);
    await page.clock.install();
    await use(backend);
    expect(backend.problems).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "sideways scrolling").toBeLessThanOrEqual(0);
  },
});

const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: new RegExp(`^${name}\\b`) });
const openTab = async (page: Page, name: string) => { await tab(page, name).click(); await expect(tab(page, name)).toHaveAttribute("aria-current", "page"); };
const nowCount = (page: Page) => page.locator(".strip-count");
const strip = (page: Page, callsign: string) => page.locator(".strip", { hasText: callsign });
const earlier = (page: Page) => page.getByRole("region", { name: "Seen in the last hour" });
const log = (page: Page) => page.getByRole("dialog", { name: "Netted log" });
const openLog = async (page: Page) => { await page.getByRole("button", { name: /^Netted log/ }).click(); await expect(log(page)).toBeVisible(); };
const expectSignedIn = (page: Page) => expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);

test("the count is the same signed out and signed in for the same place", async ({ page, backend }) => {
  backend.sky = [NEAR, FAR, OUTSIDE];
  backend.recorded = [LEFT];
  backend.accountArea = { ...DEFAULT_CENTER, radiusMi: 7 };
  await page.goto("/#/aircraft");
  await expect(nowCount(page)).toHaveText("2");
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  backend.signedIn = true;
  await page.reload();
  await expect(earlier(page)).toContainText("TEST4"); // the account's recorded data has arrived
  await expectSignedIn(page);
  await expect(nowCount(page)).toHaveText("2");
});

test("an aircraft recorded 55 minutes ago is listed as earlier, never counted", async ({ page, backend }) => {
  backend.signedIn = true;
  backend.sky = [NEAR];
  backend.recorded = [LEFT];
  await page.goto("/#/aircraft");
  await expect(earlier(page)).toContainText("TEST4");
  await expect(nowCount(page)).toHaveText("1");
  await expect(strip(page, "TEST4")).toHaveCount(0);
});

test("the tab badge, the page and the map all show the same number", async ({ page, backend }) => {
  backend.signedIn = true;
  backend.sky = [NEAR, FAR, OUTSIDE];
  backend.recorded = [LEFT];
  await page.goto("/");
  await expect(page.getByRole("button", { name: "2 aircraft inside your radius, 1 nearby outside it." })).toBeVisible();
  await expect(page.locator(".nav-badge")).toHaveText("2");
  await openTab(page, "Aircraft");
  await expect(nowCount(page)).toHaveText("2");
  await expect(page.locator(".strip")).toHaveCount(2);
});

test("an aircraft that leaves drops out of the count at the next update", async ({ page, backend }) => {
  backend.sky = [NEAR, FAR];
  await page.goto("/#/aircraft");
  await expect(nowCount(page)).toHaveText("2");
  backend.sky = [NEAR, { ...FAR, milesNorth: 9 }];
  await page.clock.runFor(POLL_MS);
  await expect(nowCount(page)).toHaveText("1");
  await expect(strip(page, "TEST2")).toHaveCount(0);
  await expect(earlier(page)).toContainText("TEST2");
});

test("a lost feed shows a dash instead of a number, then recovers", async ({ page, backend }) => {
  backend.sky = [NEAR];
  await page.goto("/#/aircraft");
  await expect(nowCount(page)).toHaveText("1");
  backend.feedDown = true;
  await page.clock.runFor(POLL_MS + 10_000);
  await expect(page.getByRole("status").filter({ hasText: "Feed unavailable" })).toBeVisible();
  await expect(nowCount(page)).toHaveText("1"); // still inside the two-minute grace period
  await expect(async () => {
    await page.clock.runFor(POLL_MS);
    await expect(nowCount(page)).toHaveText("—", { timeout: 500 });
  }).toPass();
  await expect(page.locator(".nav-badge")).toHaveCount(0);
  backend.feedDown = false;
  await page.clock.runFor(POLL_MS);
  await expect(nowCount(page)).toHaveText("1");
});

test("signing in switches to the area saved on the account", async ({ page, backend }) => {
  backend.signedIn = true;
  backend.accountArea = ACCOUNT_AREA;
  backend.sky = [NEAR, { ...FAR, from: ACCOUNT_AREA }];
  await page.goto("/#/aircraft");
  await expect(page.getByText("of my saved location")).toBeVisible();
  await expect(strip(page, "TEST2")).toBeVisible();
  await expect(strip(page, "TEST1")).toHaveCount(0);
  await expect(nowCount(page)).toHaveText("1");
  expect(backend.asked.at(-1)).toEqual({ latitude: ACCOUNT_AREA.latitude, longitude: ACCOUNT_AREA.longitude });
  expect(backend.accountArea).toEqual(ACCOUNT_AREA); // the browser's default never overwrites the account
});

test("signed in: replay an encounter from the log, then Back returns to where you were", async ({ page, backend }) => {
  backend.signedIn = true;
  backend.sky = [NEAR];
  backend.netted = [{ ...NEAR, visitCount: 7, visits: [{ id: "33333333-3333-4333-8333-333333333333", minutesAgo: 30 }] }];
  await page.goto("/");
  await openTab(page, "Aircraft");
  await expect(strip(page, "TEST1")).toContainText("Netted 7 times");
  await openLog(page);
  await page.goBack();
  await expect(log(page)).toHaveCount(0);
  await expect(tab(page, "Aircraft")).toHaveAttribute("aria-current", "page");
  await openLog(page);
  await log(page).getByRole("button", { name: "Replay this encounter" }).click();
  await expect(page.getByRole("heading", { name: "Encounter replay + approach/departure" })).toBeVisible();
  await expect(page.getByLabel("Recorded encounter")).toHaveValue("33333333-3333-4333-8333-333333333333");
  expect(new URL(page.url()).hash).toBe("#/history/0000a1");
  await page.goBack();
  await expect(tab(page, "Aircraft")).toHaveAttribute("aria-current", "page");
  await expect(log(page)).toHaveCount(0);
});

test("signed in: a silence in recording is shown in More and warned about in Netted", async ({ page, backend }) => {
  const at = (ago: number) => new Date(Date.now() - ago * 60_000).toISOString();
  backend.signedIn = true;
  backend.listening = [{ startedAt: at(3_000), endedAt: at(400) }, { startedAt: at(378), endedAt: at(0) }];
  await page.goto("/#/more");
  await expect(page.getByRole("img", { name: /listening 98% of the logged time/ })).toBeVisible();
  await expect(page.getByText(/^1 gap\. Longest: 22 min/)).toBeVisible();
  await openTab(page, "Netted");
  await expect(page.getByText("was not listening for 22 min")).toBeVisible();
});

test("signed in: the most frequent visitor leads and is exported even when it was not seen lately", async ({ page, backend }) => {
  const id = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, "0")}`;
  backend.signedIn = true;
  backend.logLimit = 2;
  backend.netted = [
    { ...NEAR, visitCount: 1, visits: [{ id: id(1), minutesAgo: 30 }] },
    { ...OUTSIDE, visitCount: 1, visits: [{ id: id(5), minutesAgo: 60 }] },
    { ...FAR, visitCount: 3, visits: [30_000, 31_000, 32_000].map((minutesAgo, n) => ({ id: id(n + 2), minutesAgo })) },
  ];
  await page.goto("/");
  await openTab(page, "Netted");
  const cards = page.locator(".netted-card");
  await expect(page.getByText("Listing 2 of your 3 aircraft: the most recently seen.")).toBeVisible();
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: "TEST2" })).toHaveCount(0);
  await page.getByRole("button", { name: "Most encounters" }).click();
  await expect(cards.first()).toContainText("TEST2");
  await expect(cards.first()).toContainText("3×");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Export every entry/ }).click();
  const rows = (await readFile(await (await download).path(), "utf8")).trim().split("\r\n");
  expect(rows).toHaveLength(1 + 5);
  expect(rows.filter((row) => row.includes("TEST2"))).toHaveLength(3);
  expect(rows[1]).toContain(",-86.1581,"); // a number, not text
  await expect(page.getByText("Exported 3 aircraft and 5 entries.")).toBeVisible();
  // An aircraft only the ranking brought in can still be replayed.
  await cards.first().getByRole("button", { name: /^Entry log/ }).click();
  await page.getByRole("button", { name: "Replay this encounter" }).first().click();
  await expect(page.getByLabel("Recorded encounter")).toHaveValue(id(2));
});

test("every tab opens cleanly", async ({ page, backend }) => {
  backend.signedIn = true;
  backend.sky = [NEAR];
  await page.goto("/");
  for (const name of ["Aircraft", "Netted", "History", "Saved", "More", "Map"]) {
    await openTab(page, name);
    await expect(page.getByText("could not load")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name}: sideways scrolling`).toBeLessThanOrEqual(0);
  }
});
