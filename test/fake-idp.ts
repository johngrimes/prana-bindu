// A test-only OpenID Connect provider standing in for Signet (or any OIDC server) in unit, e2e, Scriptable and iOS UI
// tests. It signs in one configurable user without any login page: `/authorize` redirects straight back with a code.
//
// Supported: discovery (OIDC and RFC 8414), JWKS, authorization code with PKCE S256, refresh token rotation, RFC 8707
// resource indicators (the access token's `aud` is the requested resource or, with `audience`, always that one, as
// Signet's single-audience endpoints do), dynamic client registration (RFC 7591), end-session, and `POST /test/tokens`, which mints a token set without a
// browser (for tests that inject credentials). When run standalone, `POST /test/subject` (`sub`) and
// `POST /test/fail-next-authorization` (`error`) do what `setSubject` and `failNextAuthorization` do in-process.
//
// Run standalone: `npx tsx test/fake-idp.ts --port 4999 --subject user-1`. The issuer is printed on stdout.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { parseArgs } from "node:util";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";

export interface FakeClient {
  id: string;
  /** Confidential clients authenticate at the token endpoint (basic or post); public clients must use PKCE. */
  secret?: string;
}

export interface FakeIdpOptions {
  port?: number;
  /** The `sub` of the user every authorization signs in as. */
  subject?: string;
  clients?: FakeClient[];
  /** Access token lifetime in seconds. */
  accessTokenTtl?: number;
  /**
   * The one audience every token is for, as on a Signet endpoint: a `resource` naming anything else is refused with
   * `invalid_target`. Without it, the requested resource becomes the audience.
   */
  audience?: string;
  /** Whether discovery advertises `end_session_endpoint` (default true; Signet has none). */
  endSession?: boolean;
}

export interface TokenSet {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  id_token?: string;
  scope: string;
}

export interface MintOptions {
  /** Access token audience (the resource). */
  aud: string;
  sub?: string;
  clientId?: string;
  expiresIn?: number;
  scope?: string;
}

export interface FakeIdp {
  issuer: string;
  /** Changes the user later authorizations sign in as. */
  setSubject(subject: string): void;
  /** When set, the next `/authorize` redirects back with this OAuth error instead of a code. */
  failNextAuthorization(error: string | null): void;
  mint(options: MintOptions): Promise<TokenSet>;
  /** Signs arbitrary claims with the IdP key (for tests of rejected tokens). */
  sign(claims: Record<string, unknown>, header?: { typ?: string }): Promise<string>;
  close(): Promise<void>;
}

export const DEFAULT_CLIENTS: FakeClient[] = [
  { id: "prana-web", secret: "prana-web-secret" },
  { id: "prana-native" },
];
export const DEFAULT_SUBJECT = "user-1";

interface PendingCode {
  clientId: string;
  redirectUri: string;
  codeChallenge?: string;
  nonce?: string;
  scope: string;
  resource?: string;
  sub: string;
  expiresAt: number;
}

interface RefreshGrant {
  clientId: string;
  scope: string;
  resource?: string;
  sub: string;
}

const s256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");
const secret = () => randomBytes(24).toString("base64url");

async function readBody(req: IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if ((req.headers["content-type"] ?? "").includes("application/json")) {
    const parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  }
  return Object.fromEntries(new URLSearchParams(text));
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

const oauthError = (res: ServerResponse, error: string, description = error, status = 400) =>
  send(res, status, { error, error_description: description });

export async function startFakeIdp(options: FakeIdpOptions = {}): Promise<FakeIdp> {
  const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
  const kid = randomUUID();
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" };
  const clients = new Map((options.clients ?? DEFAULT_CLIENTS).map((c) => [c.id, c]));
  const accessTtl = options.accessTokenTtl ?? 3600;
  let subject = options.subject ?? DEFAULT_SUBJECT;
  let nextAuthorizationError: string | null = null;
  const codes = new Map<string, PendingCode>();
  const refreshTokens = new Map<string, RefreshGrant & { used: boolean }>();
  let issuer = "";

  const sign = (claims: Record<string, unknown>, header: { typ?: string } = {}) =>
    new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid, ...header }).sign(privateKey);

  async function issue(grant: RefreshGrant, nonce?: string, ttl = accessTtl): Promise<TokenSet> {
    const now = Math.floor(Date.now() / 1000);
    const access_token = await sign(
      {
        iss: issuer,
        sub: grant.sub,
        aud: grant.resource ?? options.audience ?? grant.clientId,
        client_id: grant.clientId,
        scope: grant.scope,
        iat: now,
        exp: now + ttl,
        jti: randomUUID(),
        type: "access",
      },
      { typ: "at+jwt" },
    );
    const refresh_token = secret();
    refreshTokens.set(refresh_token, { ...grant, used: false });
    const set: TokenSet = { access_token, token_type: "Bearer", expires_in: ttl, refresh_token, scope: grant.scope };
    if (grant.scope.split(" ").includes("openid")) {
      set.id_token = await sign({
        iss: issuer,
        sub: grant.sub,
        aud: grant.clientId,
        iat: now,
        exp: now + 300,
        ...(nonce === undefined ? {} : { nonce }),
      });
    }
    return set;
  }

  /** Client authentication: basic or post for confidential clients; public clients send only `client_id`. */
  function authenticateClient(req: IncomingMessage, body: Record<string, string>): FakeClient | null {
    let id = body.client_id;
    let presented = body.client_secret;
    const basic = /^Basic\s+(\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
    if (basic) {
      const [user, pass] = Buffer.from(basic, "base64").toString("utf8").split(":");
      id = decodeURIComponent(user ?? "");
      presented = decodeURIComponent(pass ?? "");
    }
    const client = id ? clients.get(id) : undefined;
    if (!client) return null;
    if (client.secret !== undefined && client.secret !== presented) return null;
    return client;
  }

  const acceptsResource = (resource: string | undefined) =>
    resource === undefined || options.audience === undefined || resource === options.audience;

  async function token(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readBody(req);
    const client = authenticateClient(req, body);
    if (!client) return oauthError(res, "invalid_client", "Unknown client or bad credentials", 401);
    switch (body.grant_type) {
      case "authorization_code": {
        const pending = body.code ? codes.get(body.code) : undefined;
        if (body.code) codes.delete(body.code);
        if (!pending || pending.expiresAt < Date.now() || pending.clientId !== client.id) return oauthError(res, "invalid_grant");
        if (pending.redirectUri !== body.redirect_uri) return oauthError(res, "invalid_grant", "redirect_uri mismatch");
        if (pending.codeChallenge !== undefined && s256(body.code_verifier ?? "") !== pending.codeChallenge) {
          return oauthError(res, "invalid_grant", "PKCE verification failed");
        }
        if (!acceptsResource(body.resource)) return oauthError(res, "invalid_target");
        const resource = body.resource ?? pending.resource;
        return send(res, 200, await issue({ clientId: client.id, scope: pending.scope, resource, sub: pending.sub }, pending.nonce));
      }
      case "refresh_token": {
        const grant = body.refresh_token ? refreshTokens.get(body.refresh_token) : undefined;
        if (!grant || grant.used || grant.clientId !== client.id) return oauthError(res, "invalid_grant", "Refresh token invalid or reused");
        if (!acceptsResource(body.resource)) return oauthError(res, "invalid_target");
        grant.used = true;
        return send(res, 200, await issue({ clientId: grant.clientId, scope: grant.scope, resource: body.resource ?? grant.resource, sub: grant.sub }));
      }
      default:
        return oauthError(res, "unsupported_grant_type");
    }
  }

  function authorize(url: URL, res: ServerResponse): void {
    const q = url.searchParams;
    const client = clients.get(q.get("client_id") ?? "");
    const redirectUri = q.get("redirect_uri");
    if (!client || !redirectUri) return oauthError(res, "invalid_request", "Unknown client or missing redirect_uri");
    const back = new URL(redirectUri);
    const state = q.get("state");
    if (state !== null) back.searchParams.set("state", state);
    back.searchParams.set("iss", issuer);
    const fail = (error: string) => {
      back.searchParams.set("error", error);
      res.writeHead(302, { location: back.toString() }).end();
    };
    if (nextAuthorizationError !== null) {
      const error = nextAuthorizationError;
      nextAuthorizationError = null;
      return fail(error);
    }
    if (q.get("response_type") !== "code") return fail("unsupported_response_type");
    if (!acceptsResource(q.get("resource") ?? undefined)) return fail("invalid_target");
    const challenge = q.get("code_challenge") ?? undefined;
    if (challenge !== undefined && q.get("code_challenge_method") !== "S256") return fail("invalid_request");
    if (client.secret === undefined && challenge === undefined) return fail("invalid_request");
    const code = secret();
    codes.set(code, {
      clientId: client.id,
      redirectUri,
      codeChallenge: challenge,
      nonce: q.get("nonce") ?? undefined,
      scope: q.get("scope") ?? "",
      resource: q.get("resource") ?? undefined,
      sub: subject,
      expiresAt: Date.now() + 60_000,
    });
    back.searchParams.set("code", code);
    res.writeHead(302, { location: back.toString() }).end();
  }

  const metadata = () => ({
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    registration_endpoint: `${issuer}/register`,
    ...(options.endSession === false ? {} : { end_session_endpoint: `${issuer}/end_session` }),
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post", "none"],
    id_token_signing_alg_values_supported: ["RS256"],
    subject_types_supported: ["public"],
    scopes_supported: ["openid", "profile", "offline_access"],
  });

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", issuer);
    const route = `${req.method} ${url.pathname}`;
    const handle = async () => {
      switch (route) {
        case "GET /.well-known/openid-configuration":
        case "GET /.well-known/oauth-authorization-server":
          return send(res, 200, metadata());
        case "GET /jwks":
          return send(res, 200, { keys: [jwk] });
        case "GET /authorize":
          return authorize(url, res);
        case "POST /token":
          return token(req, res);
        case "GET /end_session": {
          const back = url.searchParams.get("post_logout_redirect_uri");
          if (back) return void res.writeHead(302, { location: back }).end();
          return void res.writeHead(200, { "content-type": "text/html" }).end("<p>Signed out</p>");
        }
        case "POST /register": {
          const body = await readBody(req);
          const id = `dcr-${randomUUID()}`;
          clients.set(id, { id });
          return send(res, 201, { client_id: id, token_endpoint_auth_method: "none", redirect_uris: body.redirect_uris });
        }
        case "POST /test/subject": {
          subject = (await readBody(req)).sub ?? DEFAULT_SUBJECT;
          return send(res, 200, { sub: subject });
        }
        case "POST /test/fail-next-authorization": {
          nextAuthorizationError = (await readBody(req)).error ?? null;
          return send(res, 200, { error: nextAuthorizationError });
        }
        case "POST /test/tokens": {
          const body = await readBody(req);
          if (!body.aud) return oauthError(res, "invalid_request", "aud is required");
          return send(res, 200, await mint({ aud: body.aud, sub: body.sub, clientId: body.client_id, expiresIn: body.expires_in ? Number(body.expires_in) : undefined, scope: body.scope }));
        }
        default:
          return send(res, 404, { error: "not_found" });
      }
    };
    handle().catch((error: unknown) => send(res, 500, { error: "server_error", error_description: String(error) }));
  });

  const mint = (m: MintOptions): Promise<TokenSet> =>
    issue(
      { clientId: m.clientId ?? "prana-native", scope: m.scope ?? "openid offline_access", resource: m.aud, sub: m.sub ?? subject },
      undefined,
      m.expiresIn,
    );

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, resolve));
  issuer = `http://localhost:${(server.address() as AddressInfo).port}`;

  return {
    issuer,
    setSubject: (s) => {
      subject = s;
    },
    failNextAuthorization: (error) => {
      nextAuthorizationError = error;
    },
    mint,
    sign: (claims, header) => sign(claims, header),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

// Standalone mode.
if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: {
      port: { type: "string", default: "4999" },
      subject: { type: "string", default: DEFAULT_SUBJECT },
      "access-token-ttl": { type: "string" },
      audience: { type: "string" },
    },
  });
  const idp = await startFakeIdp({
    port: Number(values.port),
    subject: values.subject,
    accessTokenTtl: values["access-token-ttl"] ? Number(values["access-token-ttl"]) : undefined,
    audience: values.audience,
  });
  console.log(`Fake IdP listening: ${idp.issuer}`);
}
