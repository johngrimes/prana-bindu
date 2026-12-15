import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import { z } from "zod";
import type { OidcConfig } from "../../config.js";
import type { AppDb } from "../../db/connection.js";
import { oidcLogins, sessions } from "../../db/schema.js";
import type { AuthConfigInfo } from "../../shared/schemas.js";

export const SESSION_COOKIE = "pb_session";
/** Binds a pending sign-in to the browser that started it (login CSRF); holds the `state`. */
export const LOGIN_COOKIE = "pb_login";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Sliding sessions are re-extended at most this often (avoids a write per request). */
export const SESSION_REFRESH_MS = 60 * 60 * 1000;
export const LOGIN_TTL_MS = 10 * 60 * 1000;
export const CALLBACK_PATH = "/api/v1/auth/callback";
/** Scopes native and MCP clients request: an ID token for the user and a refresh token. */
export const NATIVE_SCOPES = "openid offline_access";
/** Accepted difference between our clock and the IdP's when checking `exp`, `nbf` and `iat`. */
const CLOCK_TOLERANCE_S = 30;

export interface AuthConfig {
  origin: string;
  oidc: OidcConfig;
}

/** Failure the HTTP layer reports as `{error: {code, message}}` with `status`. */
export class AuthError extends Error {
  override name = "AuthError";
  constructor(
    readonly code: string,
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 502,
  ) {
    super(message);
  }
}

export const sha256Hex = (value: string): string => createHash("sha256").update(value).digest("hex");
const randomSecret = (): string => randomBytes(32).toString("base64url");

/** The parts of the IdP's discovery document (OpenID Connect Discovery or RFC 8414) prana uses. */
const IdpMetadata = z.object({
  issuer: z.string(),
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
  jwks_uri: z.url(),
  end_session_endpoint: z.url().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
});
type IdpMetadata = z.infer<typeof IdpMetadata>;

const TokenResponse = z.object({ id_token: z.string() });

/** Fetch with a deadline, so an unresponsive IdP fails a request instead of hanging it. */
const IDP_TIMEOUT_MS = 10_000;

export interface SessionCheck {
  /** True when the sliding expiry was extended (cookie should be re-issued). */
  refreshed: boolean;
}

export interface PendingLogin {
  /** Authorization URL at the IdP the browser is sent to. */
  url: string;
  /** The `state`, also stored in the browser's `pb_login` cookie. */
  state: string;
}

/**
 * Authentication by an external OAuth 2.0 / OIDC server (docs/plan.md §Auth). Browsers sign in with the
 * authorization code flow as a confidential client and then hold a prana session; every other client sends the
 * IdP's JWT access tokens, whose audience must be this server. Only allowlisted subjects get in.
 */
export class AuthService {
  private metadataPromise: Promise<IdpMetadata> | undefined;
  private jwks: JWTVerifyGetKey | undefined;
  readonly resources: [string, string];

  constructor(
    private readonly db: AppDb,
    readonly config: AuthConfig,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.resources = [config.origin, `${config.origin}/mcp`];
  }

  private iso(offsetMs = 0): string {
    return new Date(this.now().getTime() + offsetMs).toISOString();
  }

  isAllowed(subject: string): boolean {
    return this.config.oidc.allowedSubjects.includes(subject);
  }

  // -- IdP discovery ----------------------------------------------------------

  /** Discovery document, fetched on first use and cached; a failure is retried on the next call. */
  metadata(): Promise<IdpMetadata> {
    this.metadataPromise ??= this.discover().catch((err: unknown) => {
      this.metadataPromise = undefined;
      throw err;
    });
    return this.metadataPromise;
  }

  private async discover(): Promise<IdpMetadata> {
    const { issuer } = this.config.oidc;
    const base = issuer.replace(/\/$/, "");
    for (const path of ["/.well-known/openid-configuration", "/.well-known/oauth-authorization-server"]) {
      let res: Response;
      try {
        res = await fetch(`${base}${path}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(IDP_TIMEOUT_MS) });
      } catch (err) {
        throw new AuthError("idp_unavailable", `The sign-in server ${issuer} could not be reached: ${(err as Error).message}`, 502);
      }
      if (res.status === 404) continue;
      const parsed = res.ok ? IdpMetadata.safeParse(await res.json().catch(() => null)) : null;
      if (!parsed?.success) throw new AuthError("idp_unavailable", `The sign-in server ${issuer} returned an invalid discovery document`, 502);
      if (parsed.data.issuer !== issuer) {
        throw new AuthError("idp_unavailable", `The sign-in server's discovery document names issuer ${parsed.data.issuer}, not ${issuer}`, 502);
      }
      return parsed.data;
    }
    throw new AuthError("idp_unavailable", `The sign-in server ${issuer} has no discovery document`, 502);
  }

  /**
   * The IdP's signing keys. Failing to fetch them (network, timeout, non-200, malformed set) is the IdP's fault,
   * not the token's: it becomes 502 `idp_unavailable`, so clients keep tokens that are still valid.
   */
  private async keys(): Promise<JWTVerifyGetKey> {
    if (!this.jwks) {
      const { jwks_uri } = await this.metadata();
      const remote = createRemoteJWKSet(new URL(jwks_uri), { timeoutDuration: IDP_TIMEOUT_MS });
      this.jwks = async (header, token) => {
        try {
          return await remote(header, token);
        } catch (err) {
          // Retrieval failures only: network errors (not JOSE errors), timeouts, malformed sets and non-200 answers
          // (a plain JOSEError). Anything else, such as an unsupported `alg` or no matching key, is the token's fault.
          const retrieval =
            !(err instanceof errors.JOSEError) ||
            err instanceof errors.JWKSTimeout ||
            err instanceof errors.JWKSInvalid ||
            err.code === errors.JOSEError.code;
          if (!retrieval) throw err;
          throw new AuthError("idp_unavailable", `The sign-in server's signing keys could not be fetched: ${(err as Error).message}`, 502);
        }
      };
    }
    return this.jwks;
  }

  /** `/api/v1/auth/config`: what native clients need to sign in. */
  publicConfig(): AuthConfigInfo {
    return {
      issuer: this.config.oidc.issuer,
      clientId: this.config.oidc.publicClientId ?? null,
      // The MCP resource, because MCP clients must ask for exactly it (RFC 9728) and a single-audience endpoint
      // (Signet's) then issues every token for it. Tokens for the origin are accepted too.
      resource: this.resources[1],
      scopes: NATIVE_SCOPES,
    };
  }

  // -- Browser sign-in (authorization code + PKCE, confidential client) -------

  async beginLogin(returnTo: string): Promise<PendingLogin> {
    const meta = await this.metadata();
    const state = randomSecret();
    const nonce = randomSecret();
    const codeVerifier = randomSecret();
    this.db.delete(oidcLogins).where(lte(oidcLogins.expiresAt, this.iso())).run();
    this.db
      .insert(oidcLogins)
      .values({ stateHash: sha256Hex(state), nonce, codeVerifier, returnTo, expiresAt: this.iso(LOGIN_TTL_MS) })
      .run();
    const url = new URL(meta.authorization_endpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", this.config.oidc.clientId);
    url.searchParams.set("redirect_uri", `${this.config.origin}${CALLBACK_PATH}`);
    url.searchParams.set("scope", "openid");
    url.searchParams.set("state", state);
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("code_challenge", createHash("sha256").update(codeVerifier).digest("base64url"));
    url.searchParams.set("code_challenge_method", "S256");
    return { url: url.toString(), state };
  }

  /**
   * Finishes a sign-in started by `beginLogin`: consumes the pending login, redeems the code and verifies the ID
   * token. Returns the new session id and where the browser goes next.
   */
  async completeLogin(state: string, code: string): Promise<{ sessionId: string; returnTo: string }> {
    const pending = this.db
      .delete(oidcLogins)
      .where(and(eq(oidcLogins.stateHash, sha256Hex(state)), gt(oidcLogins.expiresAt, this.iso())))
      .returning()
      .get();
    if (!pending) throw new AuthError("login_expired", "The sign-in attempt is unknown or has expired", 400);
    const meta = await this.metadata();
    const { clientId, clientSecret } = this.config.oidc;
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: `${this.config.origin}${CALLBACK_PATH}`,
      code_verifier: pending.codeVerifier,
    });
    const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
    const methods = meta.token_endpoint_auth_methods_supported;
    if (methods && !methods.includes("client_secret_basic") && methods.includes("client_secret_post")) {
      body.set("client_id", clientId);
      body.set("client_secret", clientSecret);
    } else {
      // RFC 6749 §2.3.1: form-encode both parts before Base64.
      const credentials = `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`;
      headers.Authorization = `Basic ${Buffer.from(credentials).toString("base64")}`;
    }
    let res: Response;
    try {
      res = await fetch(meta.token_endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(IDP_TIMEOUT_MS) });
    } catch (err) {
      throw new AuthError("idp_unavailable", `The sign-in server could not be reached: ${(err as Error).message}`, 502);
    }
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = (json as { error?: unknown } | null)?.error;
      throw new AuthError("login_failed", `The sign-in server refused the code${typeof detail === "string" ? ` (${detail})` : ""}`, 400);
    }
    const tokens = TokenResponse.safeParse(json);
    if (!tokens.success) throw new AuthError("login_failed", "The sign-in server returned no ID token", 400);
    let subject: string;
    try {
      const { payload } = await jwtVerify(tokens.data.id_token, await this.keys(), {
        issuer: this.config.oidc.issuer,
        audience: clientId,
        clockTolerance: CLOCK_TOLERANCE_S,
        currentDate: this.now(),
        requiredClaims: ["sub"],
      });
      if (payload.nonce !== pending.nonce) throw new Error("nonce mismatch");
      subject = payload.sub!;
    } catch (err) {
      throw new AuthError("login_failed", `The ID token is invalid: ${(err as Error).message}`, 400);
    }
    if (!this.isAllowed(subject)) throw new AuthError("forbidden", `The account ${subject} is not allowed to use this server`, 403);
    return { sessionId: this.createSession(subject), returnTo: pending.returnTo };
  }

  /** Where the browser goes after signing out here, to end the IdP session too; null when the IdP has no such endpoint. */
  async endSessionUrl(): Promise<string | null> {
    let meta: IdpMetadata;
    try {
      meta = await this.metadata();
    } catch {
      return null;
    }
    if (!meta.end_session_endpoint) return null;
    const url = new URL(meta.end_session_endpoint);
    url.searchParams.set("client_id", this.config.oidc.clientId);
    url.searchParams.set("post_logout_redirect_uri", `${this.config.origin}/login`);
    return url.toString();
  }

  // -- Bearer access tokens ---------------------------------------------------

  /** Verifies an IdP access token (JWT) issued for this server; returns its subject. */
  async verifyAccessToken(token: string): Promise<string> {
    let subject: string;
    try {
      const { payload } = await jwtVerify(token, await this.keys(), {
        issuer: this.config.oidc.issuer,
        audience: this.resources,
        clockTolerance: CLOCK_TOLERANCE_S,
        currentDate: this.now(),
        requiredClaims: ["sub", "exp"],
      });
      // Some servers mark every token with `type`; a refresh token must never pass as an access token.
      if (payload.type !== undefined && payload.type !== "access") throw new Error("not an access token");
      subject = payload.sub!;
    } catch (err) {
      if (err instanceof AuthError) throw err;
      const reason = err instanceof errors.JWTExpired ? "The access token has expired" : "The bearer token is invalid";
      throw new AuthError("invalid_token", reason, 401);
    }
    if (!this.isAllowed(subject)) throw new AuthError("forbidden", `The account ${subject} is not allowed to use this server`, 403);
    return subject;
  }

  // -- Sessions ---------------------------------------------------------------

  createSession(subject: string): string {
    const id = randomSecret();
    this.db
      .insert(sessions)
      .values({ idHash: sha256Hex(id), subject, createdAt: this.iso(), lastSeenAt: this.iso(), expiresAt: this.iso(SESSION_TTL_MS) })
      .run();
    return id;
  }

  /** Valid, unexpired session of a still-allowed subject; slides the expiry (at most hourly). */
  checkSession(id: string): SessionCheck | null {
    const idHash = sha256Hex(id);
    const row = this.db.select().from(sessions).where(eq(sessions.idHash, idHash)).get();
    const nowMs = this.now().getTime();
    if (!row || Date.parse(row.expiresAt) <= nowMs || !this.isAllowed(row.subject)) {
      this.db.delete(sessions).where(lte(sessions.expiresAt, this.iso())).run();
      if (row) this.db.delete(sessions).where(eq(sessions.idHash, idHash)).run();
      return null;
    }
    if (nowMs - Date.parse(row.lastSeenAt) < SESSION_REFRESH_MS) return { refreshed: false };
    this.db.update(sessions).set({ lastSeenAt: this.iso(), expiresAt: this.iso(SESSION_TTL_MS) }).where(eq(sessions.idHash, idHash)).run();
    this.db.delete(sessions).where(lte(sessions.expiresAt, this.iso())).run();
    return { refreshed: true };
  }

  destroySession(id: string): void {
    this.db.delete(sessions).where(eq(sessions.idHash, sha256Hex(id))).run();
  }
}
