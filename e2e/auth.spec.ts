import { ISSUER, expect, idpControl, signIn, test } from "./fixtures";

test("sign in through the sign-in server, sign out of both, and sign back in", async ({ page }) => {
  const visited: string[] = [];
  page.on("request", (r) => {
    if (r.isNavigationRequest()) visited.push(r.url());
  });
  // Protected pages go to the sign-in server and come back to themselves.
  await page.goto("/flagged");
  await expect(page).toHaveURL(/\/flagged$/);
  await expect(page.getByRole("heading", { level: 1, name: "Flagged" })).toBeVisible();
  expect(visited.some((u) => u.startsWith(`${ISSUER}/authorize?`))).toBe(true);
  expect((await page.request.get("/api/v1/auth/session")).status()).toBe(200);

  visited.length = 0;
  await page.getByRole("button", { name: "App menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(visited.some((u) => u.startsWith(`${ISSUER}/end_session?`))).toBe(true);
  await expect(page.getByRole("heading", { level: 1, name: "Signed out" })).toBeVisible();
  expect((await page.request.get("/api/v1/auth/session")).status()).toBe(401);

  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  expect((await page.request.get("/api/v1/auth/session")).status()).toBe(200);
});

test("an account outside the allowlist is refused", async ({ page }) => {
  await idpControl(page.request, "subject", { sub: "intruder" });
  try {
    await page.goto("/inbox");
    await expect(page).toHaveURL(/\/login\?error=forbidden$/);
    await expect(page.getByRole("alert")).toHaveText("This account is not allowed to use prana-bindu.");
    expect((await page.request.get("/api/v1/auth/session")).status()).toBe(401);
  } finally {
    await idpControl(page.request, "subject", { sub: "user-1" });
  }
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
});

test("a cancelled sign-in says so and offers to try again", async ({ page }) => {
  await idpControl(page.request, "fail-next-authorization", { error: "access_denied" });
  await page.goto("/inbox");
  await expect(page).toHaveURL(/\/login\?error=access_denied$/);
  await expect(page.getByRole("alert")).toHaveText("Sign-in was cancelled.");
  await signIn(page);
});

test("access tokens from the sign-in server work on the REST API and /mcp", async ({ playwright, baseURL }) => {
  const anon = await playwright.request.newContext();
  const tokens = (await idpControl(anon, "tokens", { aud: baseURL! })) as { access_token: string };
  const config = await (await anon.get(`${baseURL}/api/v1/auth/config`)).json();
  expect(config).toEqual({ issuer: ISSUER, clientId: "prana-native", resource: `${baseURL}/mcp`, scopes: "openid offline_access" });
  const bearer = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { Authorization: `Bearer ${tokens.access_token}` } });
  expect((await bearer.get("/api/v1/settings")).status()).toBe(200);
  const mcp = await bearer.post("/mcp", {
    headers: { Accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
  });
  expect(mcp.status()).toBe(200);
  expect(JSON.stringify(await mcp.json())).toContain("list_tasks");
  expect((await anon.get(`${baseURL}/api/v1/settings`, { headers: { Authorization: "Bearer forged" } })).status()).toBe(401);
  await bearer.dispose();
  await anon.dispose();
});
