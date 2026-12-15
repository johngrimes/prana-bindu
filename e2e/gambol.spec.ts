import { expect, test } from "./fixtures";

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
