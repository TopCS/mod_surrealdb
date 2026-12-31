import assert from "node:assert/strict";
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
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Live graph" }).click();
  await page.getByText(/[1-9] bridges/).waitFor();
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
  assert.deepEqual(errors, []);
  console.log("Console smoke test passed");
} finally {
  await browser.close();
}
