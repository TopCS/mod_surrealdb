import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(process.env.CONSOLE_URL || "http://127.0.0.1:5173");
  if (await page.locator("form").count()) {
    await page.getByLabel("Password").fill(process.env.SIM_VIEWER_PASSWORD);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
  }
  await page.getByText("Live", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Live calls" }).click();
  await page
    .getByPlaceholder("Search number or UUID")
    .fill("nonexistent-number");
  await page.getByText("No matching channels").waitFor();
  await page.getByRole("button", { name: "History" }).click();
  await page.locator("tbody tr").first().click();
  await page.getByText("Channel UUID").waitFor();
  await page.getByText("Open in Graph Explorer").click();
  await page.getByRole("heading", { name: "Timeline" }).waitFor();
  await page.locator(".leg-track").last().click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export report" }).click(),
  ]);
  const report = JSON.parse(await readFile(await download.path(), "utf8"));
  assert.equal(report.legs.length, await page.locator(".leg-track").count());
  assert(report.timeline.length > 0);
  await page
    .getByRole("button", { name: "Communication", exact: true })
    .click();
  await page.getByText("Top connections").waitFor();
  await page.getByPlaceholder("Any number").fill("nonexistent-number");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await page.getByText("No matching connections").waitFor();
  await page.getByTitle("Reset filters").click();
  await page.locator(".inspector .leg").first().click();
  await page.getByText("View calls").click();
  await page.locator(".inspector .leg").first().click();
  await page.getByRole("heading", { name: "Timeline" }).waitFor();
  await page
    .getByRole("button", { name: "Communication", exact: true })
    .click();
  for (const width of [1360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".canvas canvas")].some((c) => {
        const ctx = c.getContext("2d");
        return (
          ctx &&
          ctx.getImageData(0, 0, c.width, c.height).data.some((v) => v !== 0)
        );
      }),
    );
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.getByTitle("Fit graph").click();
  }
  await page
    .getByRole("button", { name: "Number Intelligence", exact: true })
    .click();
  await page.getByPlaceholder("Extension or phone number").fill("102");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByText("Top contacts").waitFor();
  await page.locator(".lists>div:last-child button").first().click();
  await page.getByTitle("Play replay").click();
  await page.getByTitle("Pause").click();
  await page.getByTitle("Next event").click();
  await page.locator(".moment[aria-current]").waitFor();
  await page.getByTitle("Previous event").click();
  await page.getByTitle("Full graph").click();
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.setViewportSize({ width: 1360, height: 880 });
  for (const [name, title] of [
    ["Traffic Analytics", "Peak CPS"],
    ["Voice Quality", "Mean MOS"],
    ["Network Topology", "channels"],
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.locator(".report").getByText(title).first().waitFor();
    if (name === "Voice Quality") {
      const csv = page.waitForEvent("download");
      await page.getByTitle("Export CSV").click();
      assert.equal((await csv).suggestedFilename(), "surrealswitch-legs.csv");
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.setViewportSize({ width: 1360, height: 880 });
  }
  assert.deepEqual(errors, []);
  console.log("Console smoke test passed");
} finally {
  await browser.close();
}
