import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { AuthError, SESSION_COOKIE, SESSION_TTL_MS, type AuthService } from "./service.js";

export interface AuthInfo {
  kind: "session" | "bearer";
  /** IdP subject of a `bearer` request. */
  subject?: string;
}

const BEARER = /^Bearer\s+(\S+)$/i;

export type AuthEnv = { Variables: { auth: AuthInfo } };

export const CSRF_HEADER = "X-Requested-With";
export const CSRF_VALUE = "prana-bindu";
const SAFE_METHODS: Record<string, true> = { GET: true, HEAD: true, OPTIONS: true };

/** Cookies are `Secure` when the public origin is https. */
export const secureCookies = (auth: AuthService): boolean => auth.config.origin.startsWith("https:");

export function setSessionCookie(c: Context, auth: AuthService, sessionId: string): void {
  setCookie(c, SESSION_COOKIE, sessionId, {
    httpOnly: true,
    secure: secureCookies(auth),
    sameSite: "Lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(c: Context, auth: AuthService): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: secureCookies(auth) });
}

/** Unsafe requests that may carry the session cookie must send `X-Requested-With: prana-bindu`. */
export function assertCsrf(c: Context): void {
  if (!SAFE_METHODS[c.req.method] && c.req.header(CSRF_HEADER) !== CSRF_VALUE) {
    throw new AuthError("csrf", `Unsafe requests authenticated by cookie require the header ${CSRF_HEADER}: ${CSRF_VALUE}`, 403);
  }
}

/**
 * RFC 6750 / RFC 9728 challenge pointing OAuth clients at the protected resource metadata (the `/mcp` document on
 * `/mcp`), with `error="invalid_token"` when a token was presented but rejected.
 */
function bearerChallenge(auth: AuthService, metadataPath: string, rejected: boolean): string {
  const metadata = `resource_metadata="${auth.config.origin}/.well-known/oauth-protected-resource${metadataPath}"`;
  return rejected ? `Bearer error="invalid_token", ${metadata}` : `Bearer ${metadata}`;
}

/** Verifies `Authorization: Bearer <IdP access token>`, adding the challenge header when it is rejected. */
async function verifyBearer(c: Context, auth: AuthService, header: string, metadataPath: string): Promise<AuthInfo> {
  const token = BEARER.exec(header)?.[1];
  try {
    if (!token) throw new AuthError("invalid_token", "The Authorization header must be `Bearer <access token>`", 401);
    return { kind: "bearer", subject: await auth.verifyAccessToken(token) };
  } catch (err) {
    if (err instanceof AuthError && err.status === 401) c.header("WWW-Authenticate", bearerChallenge(auth, metadataPath, true));
    throw err;
  }
}

/**
 * Resolves the caller from `Authorization: Bearer …` (which takes precedence and never falls back to the cookie)
 * or the session cookie. Returns null when unauthenticated; throws for a bad bearer token or a cookie request
 * failing the CSRF rule.
 */
export async function resolveAuth(c: Context, auth: AuthService): Promise<AuthInfo | null> {
  const header = c.req.header("Authorization");
  if (header !== undefined) return verifyBearer(c, auth, header, "");
  const sessionId = getCookie(c, SESSION_COOKIE);
  if (!sessionId) return null;
  const check = auth.checkSession(sessionId);
  if (!check) {
    clearSessionCookie(c, auth);
    return null;
  }
  assertCsrf(c);
  if (check.refreshed) setSessionCookie(c, auth, sessionId);
  return { kind: "session" };
}

/** Session cookie (with CSRF rule) or bearer token; sets `c.var.auth`. */
export function requireAuth(auth: AuthService): MiddlewareHandler<AuthEnv> {
  return createMiddleware<AuthEnv>(async (c, next) => {
    const info = await resolveAuth(c, auth);
    if (!info) {
      c.header("WWW-Authenticate", bearerChallenge(auth, "", false));
      throw new AuthError("unauthorized", "Authentication required", 401);
    }
    c.set("auth", info);
    await next();
  });
}

/** `/mcp`: an IdP access token only, never the session cookie. */
export function requireBearer(auth: AuthService): MiddlewareHandler<AuthEnv> {
  return createMiddleware<AuthEnv>(async (c, next) => {
    const header = c.req.header("Authorization");
    if (header === undefined) {
      c.header("WWW-Authenticate", bearerChallenge(auth, "/mcp", false));
      throw new AuthError("unauthorized", "A bearer token from the sign-in server is required", 401);
    }
    c.set("auth", await verifyBearer(c, auth, header, "/mcp"));
    await next();
  });
}
