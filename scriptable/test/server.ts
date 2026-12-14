// A minimal prana-bindu resource server for the widget's tests and previews: the real REST routes behind a bearer
// check of access tokens issued by the fake IdP (test/fake-idp.ts) for `<origin>` or `<origin>/mcp`, plus the public
// `GET /api/v1/auth/config` and `GET /api/v1/auth/session`.
import { Hono } from "hono";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Domain } from "../../src/domain/index.js";
import { createApiRoutes } from "../../src/server/api/routes.js";
import { errorResponse } from "../../src/server/errors.js";
import type { BlobStore } from "../../src/storage/types.js";
import type { Fetch } from "./scriptable.js";

export interface MockPranaOptions {
  origin: string;
  issuer: string;
  domain: Domain;
  blobStore: BlobStore;
  /** The public client id published in `/api/v1/auth/config`; null when the server has none. */
  clientId?: string | null;
  allowedSubjects?: string[];
}

export interface MockPrana {
  /** Routes the origin to the in-memory server and the issuer to the fake IdP over HTTP; anything else fails. */
  fetch: Fetch;
  /** Makes the server reject this access token from now on, as if it were revoked. */
  revoke(accessToken: string): void;
}

export function mockPrana(o: MockPranaOptions): MockPrana {
  const jwks = createRemoteJWKSet(new URL(`${o.issuer}/jwks`));
  const allowed = new Set(o.allowedSubjects ?? ["user-1"]);
  const revoked = new Set<string>();
  const app = new Hono();
  app.get("/api/v1/auth/config", (c) =>
    c.json({
      issuer: o.issuer,
      clientId: o.clientId === undefined ? "prana-native" : o.clientId,
      resource: `${o.origin}/mcp`,
      scopes: "openid offline_access",
    }),
  );
  app.use("/api/v1/*", async (c, next) => {
    const token = /^Bearer\s+(\S+)$/i.exec(c.req.header("Authorization") ?? "")?.[1];
    let sub: string | undefined;
    if (token && !revoked.has(token)) {
      try {
        sub = (await jwtVerify(token, jwks, { issuer: o.issuer, audience: [o.origin, `${o.origin}/mcp`] })).payload.sub;
      } catch {
        // Invalid, expired or for another audience.
      }
    }
    if (sub === undefined) return errorResponse(c, 401, "invalid_token", "The access token is invalid or expired");
    if (!allowed.has(sub)) return errorResponse(c, 403, "forbidden", "This account is not allowed");
    await next();
  });
  app.get("/api/v1/auth/session", (c) => c.json({ authenticated: true, via: "bearer" }));
  app.route("/api/v1", createApiRoutes({ domain: o.domain, blobStore: o.blobStore, runImport: () => Promise.reject(new Error("not used")) }));

  const fetch: Fetch = async (url, init) => {
    if (url.startsWith(`${o.origin}/`)) {
      const res = await app.request(url.slice(o.origin.length), init);
      return { status: res.status, body: await res.text() };
    }
    if (url.startsWith(`${o.issuer}/`)) {
      const res = await globalThis.fetch(url, init);
      return { status: res.status, body: await res.text() };
    }
    return new Error(`unexpected host: ${url}`);
  };
  return { fetch, revoke: (t) => void revoked.add(t) };
}
