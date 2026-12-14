import { mkdirSync } from "node:fs";
import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";

/** The fake OIDC provider started by playwright.config.ts. */
export const ISSUER = process.env.PRANA_E2E_ISSUER!;

/** Calls one of the fake IdP's `/test/*` control endpoints (form-encoded). */
export async function idpControl(request: APIRequestContext, path: string, form: Record<string, string>): Promise<unknown> {
  const res = await request.post(`${ISSUER}/test/${path}`, { form });
  if (!res.ok()) throw new Error(`fake IdP ${path} → ${res.status()} ${await res.text()}`);
  return res.json();
}

/** Opening any page signs in through the fake IdP (it needs no login form) and lands on that page. */
export async function signIn(page: Page): Promise<void> {
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
}

const HEADERS = { "X-Requested-With": "prana-bindu" };

export interface Api {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, data?: unknown): Promise<T>;
  patch<T>(path: string, data: unknown): Promise<T>;
  put<T>(path: string, data: unknown): Promise<T>;
  del(path: string): Promise<void>;
}

/** Small REST helper bound to the signed-in browser context (shares its session cookie). */
export function apiFor(request: APIRequestContext): Api {
  async function call<T>(method: string, path: string, data?: unknown): Promise<T> {
    const res = await request.fetch(`/api/v1${path}`, { method, data, headers: HEADERS });
    if (!res.ok()) throw new Error(`${method} ${path} → ${res.status()} ${await res.text()}`);
    return (res.status() === 204 ? undefined : await res.json()) as T;
  }
  return {
    get: <T>(path: string) => call<T>("GET", path),
    post: <T>(path: string, data: unknown = {}) => call<T>("POST", path, data),
    patch: <T>(path: string, data: unknown) => call<T>("PATCH", path, data),
    put: <T>(path: string, data: unknown) => call<T>("PUT", path, data),
    del: (path: string) => call<void>("DELETE", path),
  };
}

/** Unique suffix so specs sharing one server never collide on names. */
export const uniq = (label: string) => `${label} ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

export const test = base.extend<{ api: Api; signedIn: Page }>({
  signedIn: async ({ page }, use) => {
    await signIn(page);
    // Keep the user time zone aligned with the browser so the time-zone banner stays out of the way.
    await apiFor(page.request).patch("/settings", { timeZone: "Australia/Brisbane" });
    await use(page);
  },
  api: async ({ signedIn }, use) => {
    await use(apiFor(signedIn.request));
  },
});

export { expect };

/** Saves a full-page screenshot under test-results/screenshots for visual review. */
export async function snap(page: Page, name: string): Promise<void> {
  mkdirSync("test-results/screenshots", { recursive: true });
  await page.screenshot({ path: `test-results/screenshots/${name}.png`, fullPage: false });
}

/** Locates an outline row by its exact title. */
export function row(page: Page, title: string) {
  return page.getByRole("treeitem", { name: title, exact: true });
}
