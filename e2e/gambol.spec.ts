import { expect, row, test, uniq } from "./fixtures";

test.describe("Gambol design", () => {
  test("uses the Gambol workspace and transparent light and dark palettes", async ({ signedIn: page, api }) => {
    await api.patch("/settings", { theme: "light" });
    await api.post("/tasks", { name: "Gambol check", inbox: true });
    await page.goto("/inbox");
    await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
    await page.waitForLoadState("networkidle");

    await expect(page.locator("main#main")).toHaveClass(/gambol-workspace-main/);
    await expect(page.locator("header.gambol-topbar")).toBeVisible();
    await expect(page.locator("nav.gambol-rail")).toBeVisible();
    await expect(page.locator("nav.gambol-tabbar")).toBeHidden();
    await expect(page.locator(".gambol-tree")).toBeVisible();

    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(249, 245, 236)");
    expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain("Recursive");

    await api.patch("/settings", { theme: "dark" });
    await page.goto("/inbox");
    await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(23, 19, 15)");
  });

  test("switches to the Gambol phone shell with a tab bar, drawer and full-screen inspector", async ({ signedIn: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/projects");
    await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();

    await expect(page.locator("nav.gambol-tabbar")).toBeVisible();
    await expect(page.locator("nav.gambol-rail")).toBeHidden();
    await expect(page.locator("button.gambol-fab")).toBeVisible();

    await page.getByRole("button", { name: "Show sidebar" }).click();
    await expect(page.locator("dialog.gambol-drawer[open]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog.gambol-drawer[open]")).toHaveCount(0);
  });

  test.describe("on a touch phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test("lines the inspector's Done chevron up with the content and centres it in its bar", async ({ signedIn: page, api }) => {
      const title = uniq("Done alignment check");
      await api.post("/tasks", { name: title, inbox: true });
      await page.goto("/inbox");
      await row(page, title).getByTestId("row-title").click();
      const sheet = page.getByRole("dialog", { name: "Inspector" });
      await expect(sheet).toBeVisible();

      // Measured in one pass once the sheet has slid in, so every box comes from the same frame.
      const measure = () =>
        sheet.evaluate(async (el) => {
          await Promise.all(el.getAnimations().map((a) => a.finished));
          const bar = el.querySelector(".gambol-subbar")!;
          const button = bar.querySelector("button")!.getBoundingClientRect();
          const barBox = bar.getBoundingClientRect();
          const icon = bar.querySelector("button svg")!.getBoundingClientRect();
          return {
            // Lucide's chevron-left path ("m15 18-6-6 6-6", 2-unit stroke) starts 8 of its 24 units in.
            chevron: icon.left + (icon.width * 8) / 24,
            label: el.querySelector(".gambol-inspector-header .gambol-section-label")!.getBoundingClientRect().left,
            gapAbove: button.top - barBox.top,
            gapBelow: barBox.bottom - Number.parseFloat(getComputedStyle(bar).borderBottomWidth) - button.bottom,
          };
        });
      const m = await measure();
      // The tip of the chevron sits on the same line as the "Inbox item" label below it.
      expect(Math.abs(m.chevron - m.label)).toBeLessThanOrEqual(1);
      // Done is centred vertically within the bar: the bar must not shrink to its minimum height when the
      // inspector below it is tall.
      expect(Math.abs(m.gapAbove - m.gapBelow)).toBeLessThanOrEqual(1);

      // With a left safe-area inset (a phone in landscape), the sheet and the bar must not both indent Done by it.
      await page.evaluate(() => document.documentElement.style.setProperty("--safe-left", "30px"));
      const inset = await measure();
      expect(Math.abs(inset.chevron - inset.label)).toBeLessThanOrEqual(1);
    });
  });

  test("does not scroll sideways at 320 px", async ({ signedIn: page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    for (const path of ["/inbox", "/projects", "/forecast", "/review", "/settings", "/perspectives/new/edit"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });
});
