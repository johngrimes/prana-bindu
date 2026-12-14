import { createHash } from "node:crypto";
import { OpenAPIHono } from "@hono/zod-openapi";
import { SignJWT, UnsecuredJWT } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startFakeIdp, type FakeIdp } from "../../../test/fake-idp.js";
import type { OidcConfig } from "../../config.js";
import { openDatabase, type DbHandle } from "../../db/connection.js";
import { oidcLogins, sessions } from "../../db/schema.js";
import { handleError } from "../errors.js";
import { requireAuth, requireBearer, type AuthEnv } from "./middleware.js";
import { createAuthRoutes } from "./routes.js";
import { AuthService } from "./service.js";

const ORIGIN = "https://tasks.example.com";
const DAY = 24 * 60 * 60 * 1000;
const CSRF = { "X-Requested-With": "prana-bindu" };

const cookie = (res: Response, name: string): string | undefined =>
  new RegExp(`${name}=([^;]*)`).exec(res.headers.get("set-cookie") ?? "")?.[1];
const withSession = (id: string, headers: Record<string, string> = {}) => ({ Cookie: `pb_session=${id}`, ...headers });
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe("auth", () => {
  let idp: FakeIdp;
  let other: FakeIdp;
  let handle: DbHandle;
  let now: Date;
  let oidc: OidcConfig;
  let auth: AuthService;
  let app: OpenAPIHono<AuthEnv>;

  beforeAll(async () => {
    idp = await startFakeIdp();
    other = await startFakeIdp();
  });
  afterAll(async () => {
    await idp.close();
    await other.close();
  });

  beforeEach(() => {
    handle = openDatabase(":memory:");
    now = new Date();
    idp.setSubject("user-1");
    oidc = { issuer: idp.issuer, clientId: "prana-web", clientSecret: "prana-web-secret", publicClientId: "prana-native", allowedSubjects: ["user-1"] };
    auth = new AuthService(handle.db, { origin: ORIGIN, oidc }, () => now);
    app = new OpenAPIHono<AuthEnv>();
    app.onError(handleError);
    app.route("/api/v1/auth", createAuthRoutes({ auth }));
    app.use("/api/v1/things", requireAuth(auth));
    app.get("/api/v1/things", (c) => c.json(c.var.auth));
    app.post("/api/v1/things", (c) => c.json(c.var.auth, 201));
    app.use("/mcp", requireBearer(auth));
    app.post("/mcp", (c) => c.json(c.var.auth));
  });

  /** Starts sign-in and lets the fake IdP answer; returns the callback URL (path + query) and the `pb_login` cookie. */
  async function authorize(returnTo = "/inbox"): Promise<{ callback: string; loginCookie: string }> {
    const start = await app.request(`/api/v1/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
    expect(start.status).toBe(302);
    const loginCookie = cookie(start, "pb_login")!;
    const atIdp = await fetch(start.headers.get("location")!, { redirect: "manual" });
    const back = new URL(atIdp.headers.get("location")!);
    expect(`${back.origin}${back.pathname}`).toBe(`${ORIGIN}/api/v1/auth/callback`);
    return { callback: `${back.pathname}${back.search}`, loginCookie };
  }

  const callback = (path: string, loginCookie?: string) =>
    app.request(path, { headers: loginCookie === undefined ? {} : { Cookie: `pb_login=${loginCookie}` } });

  async function signIn(): Promise<string> {
    const { callback: path, loginCookie } = await authorize();
    const res = await callback(path, loginCookie);
    expect(res.headers.get("location")).toBe("/inbox");
    return cookie(res, "pb_session")!;
  }

  describe("browser sign-in", () => {
    it("redirects to the IdP with PKCE, state and nonce, binding the state to the browser", async () => {
      const res = await app.request("/api/v1/auth/login?returnTo=%2Fprojects%3Fx%3D1");
      expect(res.status).toBe(302);
      const url = new URL(res.headers.get("location")!);
      expect(`${url.origin}${url.pathname}`).toBe(`${idp.issuer}/authorize`);
      const q = Object.fromEntries(url.searchParams);
      expect(q).toMatchObject({
        response_type: "code",
        client_id: "prana-web",
        redirect_uri: `${ORIGIN}/api/v1/auth/callback`,
        scope: "openid",
        code_challenge_method: "S256",
      });
      expect(q.state).toBe(cookie(res, "pb_login"));
      expect(q.nonce).toBeTruthy();
      expect(q.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(res.headers.get("set-cookie")).toMatch(/pb_login=[^;]+;.*Path=\/api\/v1\/auth\/callback.*HttpOnly.*Secure.*SameSite=Lax/);
      const [row] = handle.db.select().from(oidcLogins).all();
      expect(row).toMatchObject({ stateHash: createHash("sha256").update(q.state!).digest("hex"), returnTo: "/projects?x=1" });
    });

    it("signs in through the IdP, returns to the starting page and authenticates by session cookie", async () => {
      const { callback: path, loginCookie } = await authorize("/forecast");
      const res = await callback(path, loginCookie);
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/forecast");
      const sid = cookie(res, "pb_session")!;
      expect(res.headers.get("set-cookie")).toMatch(/pb_login=;/);
      expect(handle.db.select().from(sessions).all()).toEqual([expect.objectContaining({ subject: "user-1", idHash: createHash("sha256").update(sid).digest("hex") })]);
      expect(await (await app.request("/api/v1/auth/session", { headers: withSession(sid) })).json()).toEqual({ authenticated: true, via: "session" });
      expect(await (await app.request("/api/v1/things", { headers: withSession(sid) })).json()).toEqual({ kind: "session" });
      expect(handle.db.select().from(oidcLogins).all()).toEqual([]);
    });

    it("only returns to same-origin paths", async () => {
      for (const target of ["//evil.example", "/\\evil.example", "https://evil.example/", "inbox", "/x\r\nSet-Cookie: a=b"]) {
        const { callback: path, loginCookie } = await authorize(target);
        expect((await callback(path, loginCookie)).headers.get("location"), target).toBe("/");
      }
    });

    it("refuses a callback without this browser's state cookie, and a replayed or expired one", async () => {
      const first = await authorize();
      expect((await callback(first.callback)).headers.get("location")).toBe("/login?error=failed");
      expect((await callback(first.callback, "someone-elses-state")).headers.get("location")).toBe("/login?error=failed");

      const ok = await authorize();
      expect(cookie(await callback(ok.callback, ok.loginCookie), "pb_session")).toBeTruthy();
      const replay = await callback(ok.callback, ok.loginCookie);
      expect(replay.headers.get("location")).toBe("/login?error=failed");
      expect(cookie(replay, "pb_session")).toBeUndefined();

      const late = await authorize();
      now = new Date(now.getTime() + 11 * 60 * 1000);
      expect((await callback(late.callback, late.loginCookie)).headers.get("location")).toBe("/login?error=failed");
    });

    it("refuses a callback naming another issuer (mix-up) or carrying a forged code", async () => {
      const { callback: path, loginCookie } = await authorize();
      const mixed = path.replace(/iss=[^&]+/, `iss=${encodeURIComponent(other.issuer)}`);
      expect((await callback(mixed, loginCookie)).headers.get("location")).toBe("/login?error=failed");
      const forged = await authorize();
      const bad = forged.callback.replace(/code=[^&]+/, "code=forged");
      expect((await callback(bad, forged.loginCookie)).headers.get("location")).toBe("/login?error=failed");
    });

    it("reports a cancelled sign-in", async () => {
      idp.failNextAuthorization("access_denied");
      const { callback: path, loginCookie } = await authorize();
      expect((await callback(path, loginCookie)).headers.get("location")).toBe("/login?error=access_denied");
    });

    it("refuses accounts outside the allowlist", async () => {
      idp.setSubject("intruder");
      const { callback: path, loginCookie } = await authorize();
      const res = await callback(path, loginCookie);
      expect(res.headers.get("location")).toBe("/login?error=forbidden");
      expect(cookie(res, "pb_session")).toBeUndefined();
      expect(handle.db.select().from(sessions).all()).toEqual([]);
    });

    it("reports an unreachable IdP, and retries discovery on the next attempt", async () => {
      const down = new AuthService(handle.db, { origin: ORIGIN, oidc: { ...oidc, issuer: "http://127.0.0.1:9" } });
      const downApp = new OpenAPIHono<AuthEnv>().route("/api/v1/auth", createAuthRoutes({ auth: down }));
      const res = await downApp.request("/api/v1/auth/login");
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/login?error=idp_unavailable");
      await expect(down.metadata()).rejects.toThrow(/could not be reached/);
    });

    it("answers 502, not invalid_token, when the IdP's signing keys can't be fetched", async () => {
      const flaky = await startFakeIdp();
      const flakyAuth = new AuthService(handle.db, { origin: ORIGIN, oidc: { ...oidc, issuer: flaky.issuer } });
      const flakyApp = new OpenAPIHono<AuthEnv>();
      flakyApp.onError(handleError);
      flakyApp.use("/mcp", requireBearer(flakyAuth));
      flakyApp.post("/mcp", (c) => c.json(c.var.auth));
      await flakyAuth.metadata();
      const { access_token } = await flaky.mint({ aud: ORIGIN });
      await flaky.close();
      const res = await flakyApp.request("/mcp", { method: "POST", headers: bearer(access_token) });
      expect(res.status).toBe(502);
      expect((await res.json()).error.code).toBe("idp_unavailable");
      expect(res.headers.get("www-authenticate")).toBeNull();
    });

    it("refuses an IdP whose discovery document names another issuer", async () => {
      const wrong = new AuthService(handle.db, { origin: ORIGIN, oidc: { ...oidc, issuer: `${idp.issuer}/` } });
      await expect(wrong.metadata()).rejects.toThrow(/names issuer/);
    });
  });

  describe("sessions", () => {
    let sid: string;
    beforeEach(async () => {
      sid = await signIn();
    });

    it("slides the 30-day expiry on use and re-issues the cookie", async () => {
      now = new Date(now.getTime() + 29 * DAY);
      const res = await app.request("/api/v1/things", { headers: withSession(sid) });
      expect(res.status).toBe(200);
      expect(cookie(res, "pb_session")).toBe(sid);
      now = new Date(now.getTime() + 29 * DAY);
      expect((await app.request("/api/v1/things", { headers: withSession(sid) })).status).toBe(200);
    });

    it("does not rewrite the session on every request", async () => {
      now = new Date(now.getTime() + 60 * 1000);
      const res = await app.request("/api/v1/things", { headers: withSession(sid) });
      expect(res.status).toBe(200);
      expect(res.headers.get("set-cookie")).toBeNull();
    });

    it("expires after 30 idle days and clears the cookie", async () => {
      now = new Date(now.getTime() + 30 * DAY + 1);
      const res = await app.request("/api/v1/things", { headers: withSession(sid) });
      expect(res.status).toBe(401);
      expect(res.headers.get("set-cookie")).toMatch(/pb_session=;/);
      expect(handle.db.select().from(sessions).all()).toEqual([]);
    });

    it("ends sessions of a subject removed from the allowlist", async () => {
      oidc.allowedSubjects = ["someone-else"];
      expect((await app.request("/api/v1/things", { headers: withSession(sid) })).status).toBe(401);
      expect(handle.db.select().from(sessions).all()).toEqual([]);
    });

    it("enforces the CSRF header on unsafe cookie requests only", async () => {
      const blocked = await app.request("/api/v1/things", { method: "POST", headers: withSession(sid) });
      expect(blocked.status).toBe(403);
      expect((await blocked.json()).error.code).toBe("csrf");
      expect((await app.request("/api/v1/things", { method: "POST", headers: withSession(sid, CSRF) })).status).toBe(201);
      expect((await app.request("/api/v1/auth/logout", { method: "POST", headers: withSession(sid) })).status).toBe(403);
    });

    it("signs out: destroys the session and returns the IdP's end-session URL", async () => {
      const res = await app.request("/api/v1/auth/logout", { method: "POST", headers: withSession(sid, CSRF) });
      expect(res.status).toBe(200);
      const { redirectTo } = (await res.json()) as { redirectTo: string };
      const url = new URL(redirectTo);
      expect(`${url.origin}${url.pathname}`).toBe(`${idp.issuer}/end_session`);
      expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: "prana-web", post_logout_redirect_uri: `${ORIGIN}/login` });
      expect(res.headers.get("set-cookie")).toMatch(/pb_session=;/);
      expect((await app.request("/api/v1/things", { headers: withSession(sid) })).status).toBe(401);
    });

    it("signs out locally only when the IdP has no end-session endpoint", async () => {
      const plain = await startFakeIdp({ endSession: false });
      try {
        const plainAuth = new AuthService(handle.db, { origin: ORIGIN, oidc: { ...oidc, issuer: plain.issuer } });
        const plainApp = new OpenAPIHono<AuthEnv>().route("/api/v1/auth", createAuthRoutes({ auth: plainAuth }));
        const res = await plainApp.request("/api/v1/auth/logout", { method: "POST", headers: withSession(sid, CSRF) });
        expect(await res.json()).toEqual({ redirectTo: null });
        expect((await app.request("/api/v1/things", { headers: withSession(sid) })).status).toBe(401);
      } finally {
        await plain.close();
      }
    });

    it("does not accept the session cookie on /mcp", async () => {
      const res = await app.request("/mcp", { method: "POST", headers: withSession(sid, CSRF) });
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
    });
  });

  describe("bearer access tokens", () => {
    it("accepts tokens for this server (origin or /mcp audience) on the API and /mcp, without CSRF", async () => {
      for (const aud of [ORIGIN, `${ORIGIN}/mcp`]) {
        const { access_token } = await idp.mint({ aud });
        const api = await app.request("/api/v1/things", { method: "POST", headers: bearer(access_token) });
        expect(api.status, aud).toBe(201);
        expect(await api.json()).toEqual({ kind: "bearer", subject: "user-1" });
        expect((await app.request("/mcp", { method: "POST", headers: bearer(access_token) })).status, aud).toBe(200);
      }
      const { access_token } = await idp.mint({ aud: ORIGIN });
      expect(await (await app.request("/api/v1/auth/session", { headers: bearer(access_token) })).json()).toEqual({ authenticated: true, via: "bearer" });
    });

    it("rejects tokens for another audience, from another issuer, expired, of the wrong type, or malformed", async () => {
      const now = Math.floor(Date.now() / 1000);
      const claims = { iss: idp.issuer, sub: "user-1", aud: ORIGIN, iat: now, exp: now + 600 };
      const rejected = {
        "other audience": (await idp.mint({ aud: "https://elsewhere.example" })).access_token,
        "other issuer": (await other.mint({ aud: ORIGIN })).access_token,
        "other issuer's key, our iss": await other.sign(claims),
        expired: (await idp.mint({ aud: ORIGIN, expiresIn: -120 })).access_token,
        "refresh token type": await idp.sign({ ...claims, type: "refresh" }),
        "ID token": (await idp.mint({ aud: ORIGIN })).id_token!,
        "no expiry": await idp.sign({ iss: idp.issuer, sub: "user-1", aud: ORIGIN }),
        "HS256 signed": await new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode("x".repeat(32))),
        "alg none": new UnsecuredJWT(claims).encode(),
        garbage: "not-a-jwt",
      };
      for (const [label, token] of Object.entries(rejected)) {
        for (const path of ["/api/v1/things", "/mcp"]) {
          const res = await app.request(path, { method: "POST", headers: bearer(token) });
          expect(res.status, `${label} on ${path}`).toBe(401);
          expect((await res.json()).error.code, label).toBe("invalid_token");
          expect(res.headers.get("www-authenticate"), label).toMatch(/^Bearer error="invalid_token", resource_metadata="/);
        }
      }
      const noScheme = await app.request("/api/v1/things", { headers: { Authorization: "Basic abc" } });
      expect(noScheme.status).toBe(401);
    });

    it("refuses valid tokens of subjects outside the allowlist with 403", async () => {
      const { access_token } = await idp.mint({ aud: ORIGIN, sub: "intruder" });
      for (const path of ["/api/v1/things", "/mcp"]) {
        const res = await app.request(path, { method: "POST", headers: bearer(access_token) });
        expect(res.status, path).toBe(403);
        expect((await res.json()).error.code).toBe("forbidden");
      }
    });

    it("never falls back to the session cookie when the bearer token is invalid", async () => {
      const sid = await signIn();
      const res = await app.request("/api/v1/things", { headers: { ...bearer("nope"), Cookie: `pb_session=${sid}` } });
      expect(res.status).toBe(401);
    });
  });

  it("publishes the native sign-in configuration, with a null client id when none is configured", async () => {
    expect(await (await app.request("/api/v1/auth/config")).json()).toEqual({
      issuer: idp.issuer,
      clientId: "prana-native",
      resource: `${ORIGIN}/mcp`,
      scopes: "openid offline_access",
    });
    delete oidc.publicClientId;
    expect((await (await app.request("/api/v1/auth/config")).json()).clientId).toBeNull();
  });
});
