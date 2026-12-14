import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { ApiError, AuthConfigInfo, AuthSession, LogoutResult } from "../../shared/schemas.js";
import { validationHook } from "../errors.js";
import { assertCsrf, clearSessionCookie, resolveAuth, secureCookies, setSessionCookie, type AuthEnv } from "./middleware.js";
import { AuthError, CALLBACK_PATH, LOGIN_COOKIE, LOGIN_TTL_MS, SESSION_COOKIE, type AuthService } from "./service.js";

const tags = ["Auth"];
const PUBLIC: [] = [];
const json = <T extends z.ZodType>(schema: T, description: string) => ({
  content: { "application/json": { schema } },
  description,
});

/** Errors shown on the sign-in page after a failed attempt (`/login?error=…`). */
export type LoginErrorCode = "access_denied" | "forbidden" | "idp_unavailable" | "failed";

/** Same-origin path only (`/x`, never `//host`, `/\host` or control characters); anything else returns to the start page. */
const safeReturnTo = (value: string | undefined): string =>
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  value && /^\/(?![/\\])[^\x00-\x1f\x7f]*$/.test(value) ? value : "/";

const routes = {
  session: createRoute({
    method: "get",
    path: "/session",
    tags,
    summary: "Current authentication state",
    security: PUBLIC,
    responses: { 200: json(AuthSession, "Authenticated"), 401: json(ApiError, "Not authenticated") },
  }),
  config: createRoute({
    method: "get",
    path: "/config",
    tags,
    summary: "How native clients sign in: the OAuth server, the public client id and the resource to request",
    security: PUBLIC,
    responses: { 200: json(AuthConfigInfo, "Sign-in configuration") },
  }),
  login: createRoute({
    method: "get",
    path: "/login",
    tags,
    summary: "Start browser sign-in: redirects to the OAuth server",
    security: PUBLIC,
    request: { query: z.object({ returnTo: z.string().optional() }) },
    responses: { 302: { description: "To the OAuth server's authorization endpoint (or back to /login with an error)" } },
  }),
  callback: createRoute({
    method: "get",
    path: "/callback",
    tags,
    summary: "OAuth redirect URI: finishes sign-in and sets the pb_session cookie",
    security: PUBLIC,
    request: {
      query: z.object({
        code: z.string().optional(),
        state: z.string().optional(),
        error: z.string().optional(),
        iss: z.string().optional(),
      }),
    },
    responses: { 302: { description: "To the page sign-in started from, or to /login?error=… on failure" } },
  }),
  logout: createRoute({
    method: "post",
    path: "/logout",
    tags,
    summary: "Destroy the current session; returns where to end the OAuth server's session",
    security: PUBLIC,
    responses: { 200: json(LogoutResult, "Signed out"), 403: json(ApiError, "Missing X-Requested-With: prana-bindu header") },
  }),
};

/** `/api/v1/auth` routes (docs/spec.md §9 Auth row); all public. */
export function createAuthRoutes({ auth }: { auth: AuthService }): OpenAPIHono<AuthEnv> {
  const app = new OpenAPIHono<AuthEnv>({ defaultHook: validationHook });
  const loginCookie = { path: CALLBACK_PATH, secure: secureCookies(auth) };
  const failLogin = (c: Context, error: LoginErrorCode) => c.redirect(`/login?error=${error}`, 302);

  app.openapi(routes.session, async (c) => {
    const info = await resolveAuth(c, auth);
    if (!info) throw new AuthError("unauthorized", "Not signed in", 401);
    return c.json({ authenticated: true as const, via: info.kind }, 200);
  });

  app.openapi(routes.config, (c) => c.json(auth.publicConfig(), 200));

  app.openapi(routes.login, async (c) => {
    let pending;
    try {
      pending = await auth.beginLogin(safeReturnTo(c.req.valid("query").returnTo));
    } catch (err) {
      if (!(err instanceof AuthError)) throw err;
      console.error(`[prana-bindu] sign-in: ${err.message}`);
      return failLogin(c, "idp_unavailable");
    }
    setCookie(c, LOGIN_COOKIE, pending.state, { ...loginCookie, httpOnly: true, sameSite: "Lax", maxAge: LOGIN_TTL_MS / 1000 });
    return c.redirect(pending.url, 302);
  });

  app.openapi(routes.callback, async (c) => {
    const { code, state, error, iss } = c.req.valid("query");
    const expected = getCookie(c, LOGIN_COOKIE);
    deleteCookie(c, LOGIN_COOKIE, loginCookie);
    if (error !== undefined) return failLogin(c, error === "access_denied" ? "access_denied" : "failed");
    // The state must be the one this browser was given (login CSRF); RFC 9207 `iss` guards against mix-up.
    if (!code || !state || state !== expected || (iss !== undefined && iss !== auth.config.oidc.issuer)) return failLogin(c, "failed");
    let result;
    try {
      result = await auth.completeLogin(state, code);
    } catch (err) {
      if (!(err instanceof AuthError)) throw err;
      console.error(`[prana-bindu] sign-in: ${err.message}`);
      return failLogin(c, err.code === "forbidden" || err.code === "idp_unavailable" ? err.code : "failed");
    }
    setSessionCookie(c, auth, result.sessionId);
    return c.redirect(result.returnTo, 302);
  });

  app.openapi(routes.logout, async (c) => {
    assertCsrf(c);
    const sessionId = getCookie(c, SESSION_COOKIE);
    if (sessionId) auth.destroySession(sessionId);
    clearSessionCookie(c, auth);
    return c.json({ redirectTo: await auth.endSessionUrl() }, 200);
  });

  return app;
}
