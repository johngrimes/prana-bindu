// Author: John Grimes

import CryptoKit
import Foundation

/// Sign-in through the server's OAuth provider (spec §9 Auth): authorization code with PKCE (S256), a `state` that is
/// checked on return, and the server's origin as the `resource`, as a public client (no secret).
public enum OAuth {
    /// The custom URL scheme the provider redirects back to.
    public static let callbackScheme = "au.id.grimes.prana-bindu"
    /// The registered redirect URI.
    public static let redirectURI = "au.id.grimes.prana-bindu:/oauth/callback"
    /// Scopes asked for when the server does not name any.
    public static let defaultScopes = "openid offline_access"
}

/// `GET /api/v1/auth/config`: where the server's users sign in.
public struct AuthConfig: Codable, Sendable, Hashable {
    /// The provider's issuer URL.
    public var issuer: String
    /// The public client id for native apps, or nil when the server has none (the app then can't sign in).
    public var clientId: String?
    /// The resource the server publishes in `/auth/config` (`<origin>/mcp`); sent as `resource` and becomes the
    /// access token's audience.
    public var resource: String
    /// Scopes to ask for.
    public var scopes: String?

    /// Creates a configuration.
    public init(issuer: String, clientId: String?, resource: String, scopes: String?) {
        self.issuer = issuer
        self.clientId = clientId
        self.resource = resource
        self.scopes = scopes
    }
}

/// The parts of the provider's metadata (`/.well-known/openid-configuration`) the app uses.
public struct ProviderMetadata: Codable, Sendable, Hashable {
    public var issuer: String?
    public var authorizationEndpoint: URL
    public var tokenEndpoint: URL

    enum CodingKeys: String, CodingKey {
        case issuer
        case authorizationEndpoint = "authorization_endpoint"
        case tokenEndpoint = "token_endpoint"
    }

    /// Creates metadata.
    public init(issuer: String?, authorizationEndpoint: URL, tokenEndpoint: URL) {
        self.issuer = issuer
        self.authorizationEndpoint = authorizationEndpoint
        self.tokenEndpoint = tokenEndpoint
    }
}

/// A token endpoint's successful answer.
public struct TokenResponse: Codable, Sendable, Hashable {
    public var accessToken: String
    public var tokenType: String?
    /// Lifetime of the access token in seconds.
    public var expiresIn: Int?
    public var refreshToken: String?
    public var scope: String?

    enum CodingKeys: String, CodingKey {
        case accessToken = "access_token"
        case tokenType = "token_type"
        case expiresIn = "expires_in"
        case refreshToken = "refresh_token"
        case scope
    }

    /// Creates a token response.
    public init(accessToken: String, tokenType: String? = "Bearer", expiresIn: Int?, refreshToken: String?, scope: String? = nil) {
        self.accessToken = accessToken
        self.tokenType = tokenType
        self.expiresIn = expiresIn
        self.refreshToken = refreshToken
        self.scope = scope
    }
}

/// An OAuth error answer (`{"error": "invalid_grant", "error_description": "…"}`).
struct OAuthErrorBody: Decodable {
    var error: String
    var errorDescription: String?

    enum CodingKeys: String, CodingKey {
        case error
        case errorDescription = "error_description"
    }
}

/// A PKCE verifier and its S256 challenge (RFC 7636).
public struct PKCE: Sendable, Hashable {
    public let verifier: String
    public let challenge: String

    /// The challenge for `verifier`: base64url(SHA-256(verifier)) without padding.
    public init(verifier: String) {
        self.verifier = verifier
        challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    /// A fresh random verifier (32 random bytes, 43 characters).
    public static func generate() -> PKCE {
        PKCE(verifier: randomString())
    }

    /// 32 random bytes, base64url-encoded (also used for `state`).
    public static func randomString() -> String {
        var generator = SystemRandomNumberGenerator()
        return base64URL(Data((0..<32).map { _ in UInt8.random(in: .min ... .max, using: &generator) }))
    }

    static func base64URL(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}

/// One authorization request: the URL to open and what is needed to check and redeem its answer.
public struct AuthorizationRequest: Sendable, Hashable {
    public let url: URL
    public let state: String
    public let pkce: PKCE
    /// The issuer the answer's `iss` must match when present (RFC 9207).
    public let issuer: String?

    /// Builds the authorization URL for the public client.
    public init(
        endpoint: URL, clientId: String, scopes: String, resource: String, issuer: String?, state: String = PKCE.randomString(),
        pkce: PKCE = .generate()
    ) {
        var components = URLComponents(url: endpoint, resolvingAgainstBaseURL: false) ?? URLComponents()
        components.queryItems =
            (components.queryItems ?? []) + [
                URLQueryItem(name: "response_type", value: "code"),
                URLQueryItem(name: "client_id", value: clientId),
                URLQueryItem(name: "redirect_uri", value: OAuth.redirectURI),
                URLQueryItem(name: "scope", value: scopes),
                URLQueryItem(name: "state", value: state),
                URLQueryItem(name: "code_challenge", value: pkce.challenge),
                URLQueryItem(name: "code_challenge_method", value: "S256"),
                URLQueryItem(name: "resource", value: resource),
            ]
        // `+` in a query value reads as a space to most servers; URLComponents leaves it as is.
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        url = components.url ?? endpoint
        self.state = state
        self.pkce = pkce
        self.issuer = issuer
    }

    /// The authorization code in the provider's redirect, after checking its `state` (and `iss` when present).
    public func code(from callback: URL) throws(SignInError) -> String {
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        if let error = value("error") {
            if error == "access_denied" && value("error_description") == nil { throw .provider("Access was denied.") }
            throw .provider(value("error_description") ?? error)
        }
        guard value("state") == state else { throw .provider("The sign-in answer didn't match the request.") }
        if let iss = value("iss"), let issuer, iss != issuer {
            throw .provider("The sign-in answer came from a different provider.")
        }
        guard let code = value("code"), !code.isEmpty else { throw .provider("The sign-in answer had no authorization code.") }
        return code
    }
}

/// Why signing in failed.
public enum SignInError: Error, Sendable, Equatable {
    /// The server (or its provider) could not be reached.
    case unreachable(String)
    /// The server answered, but not as a prana-bindu server would.
    case notPrana
    /// The server has no public client for apps (`clientId` is null).
    case notSetUp
    /// The user closed the sign-in sheet.
    case cancelled
    /// The provider reported an error (or answered in a way that can't be used).
    case provider(String)
    /// The server accepted the token but the account is not allowed in (403).
    case forbidden
    /// The server rejected the token it was given.
    case rejected(String)

    /// A message for the user.
    public var message: String {
        switch self {
        case .unreachable(let reason): "Couldn't reach the server: \(reason)"
        case .notPrana: "That address doesn't answer like a prana-bindu server."
        case .notSetUp: "This server isn't set up for app sign-in."
        case .cancelled: "Sign-in was cancelled."
        case .provider(let reason): "The sign-in service reported an error: \(reason)"
        case .forbidden: "This account isn't allowed to use this server."
        case .rejected(let reason): "The server didn't accept the sign-in: \(reason)"
        }
    }
}

/// Why a refresh failed.
public enum TokenRefreshError: Error, Sendable, Equatable {
    /// The refresh token was rejected (`invalid_grant`, e.g. reused or revoked) or there is none: signed out.
    case signedOut
    /// The provider could not be reached or failed; the credentials are kept.
    case transport(String)
}

/// Talks to the server's auth configuration and its OAuth provider.
public struct OAuthClient: Sendable {
    /// Opens the authorization URL in a browser sheet and returns the redirect URL it ends at. Throws
    /// `SignInError.cancelled` when the user closes the sheet.
    public typealias Authorize = @MainActor @Sendable (URL) async throws -> URL

    public let session: URLSession

    /// Creates a client.
    public init(session: URLSession = .shared) {
        self.session = session
    }

    /// The server's auth configuration and its provider's metadata.
    public func discover(origin: URL) async throws(SignInError) -> (config: AuthConfig, metadata: ProviderMetadata) {
        let config = try await authConfig(origin: origin)
        guard config.clientId != nil else { throw .notSetUp }
        return (config, try await metadata(issuer: config.issuer))
    }

    /// Signs in at `origin`: discovers the provider, runs `authorize` on the authorization URL and redeems the code.
    public func signIn(origin: URL, now: @Sendable () -> Date = { Date() }, authorize: Authorize) async throws(SignInError) -> Credentials {
        let (config, metadata) = try await discover(origin: origin)
        guard let clientId = config.clientId else { throw .notSetUp }
        let request = AuthorizationRequest(
            endpoint: metadata.authorizationEndpoint, clientId: clientId, scopes: config.scopes ?? OAuth.defaultScopes,
            resource: config.resource, issuer: metadata.issuer ?? config.issuer)
        let callback: URL
        do {
            callback = try await authorize(request.url)
        } catch let error as SignInError {
            throw error
        } catch {
            throw .provider(error.localizedDescription)
        }
        let code = try request.code(from: callback)
        let tokens: TokenResponse
        switch await token(
            endpoint: metadata.tokenEndpoint,
            form: [
                ("grant_type", "authorization_code"), ("code", code), ("redirect_uri", OAuth.redirectURI),
                ("client_id", clientId), ("code_verifier", request.pkce.verifier), ("resource", config.resource),
            ])
        {
        case .success(let value): tokens = value
        case .failure(.transport(let reason)): throw .unreachable(reason)
        case .failure(.oauth(let error, let description)): throw .provider(description ?? error)
        }
        return Credentials(
            origin: origin, tokens: tokens, tokenEndpoint: metadata.tokenEndpoint, clientId: clientId, resource: config.resource,
            now: now())
    }

    /// Credentials for tokens obtained elsewhere (UI tests): discovers the token endpoint, client and resource.
    public func credentials(origin: URL, tokens: TokenResponse, now: Date) async throws(SignInError) -> Credentials {
        let (config, metadata) = try await discover(origin: origin)
        guard let clientId = config.clientId else { throw .notSetUp }
        return Credentials(
            origin: origin, tokens: tokens, tokenEndpoint: metadata.tokenEndpoint, clientId: clientId, resource: config.resource,
            now: now)
    }

    /// Refreshes `credentials` (`grant_type=refresh_token` with the client id and resource).
    public func refresh(_ credentials: Credentials) async -> Result<TokenResponse, TokenRefreshError> {
        guard let refreshToken = credentials.refreshToken else { return .failure(.signedOut) }
        let result = await token(
            endpoint: credentials.tokenEndpoint,
            form: [
                ("grant_type", "refresh_token"), ("refresh_token", refreshToken), ("client_id", credentials.clientId),
                ("resource", credentials.resource),
            ])
        switch result {
        case .success(let tokens): return .success(tokens)
        case .failure(.transport(let reason)): return .failure(.transport(reason))
        // A rejected grant or client can't be fixed by retrying: the user signs in again.
        case .failure(.oauth("invalid_grant", _)), .failure(.oauth("invalid_client", _)), .failure(.oauth("unauthorized_client", _)):
            return .failure(.signedOut)
        case .failure(.oauth(let error, let description)): return .failure(.transport(description ?? error))
        }
    }

    // MARK: Requests

    private func authConfig(origin: URL) async throws(SignInError) -> AuthConfig {
        var base = origin.absoluteString
        while base.hasSuffix("/") { base.removeLast() }
        guard let url = URL(string: base + "/api/v1/auth/config") else { throw .notPrana }
        let (data, status) = try await get(url)
        guard status == 200, let config = try? JSONDecoder().decode(AuthConfig.self, from: data) else { throw .notPrana }
        return config
    }

    /// The provider's metadata from OpenID discovery, falling back to OAuth server metadata (RFC 8414).
    private func metadata(issuer: String) async throws(SignInError) -> ProviderMetadata {
        var base = issuer
        while base.hasSuffix("/") { base.removeLast() }
        for path in ["/.well-known/openid-configuration", "/.well-known/oauth-authorization-server"] {
            guard let url = URL(string: base + path) else { break }
            let (data, status) = try await get(url)
            if status == 200, let metadata = try? JSONDecoder().decode(ProviderMetadata.self, from: data) { return metadata }
        }
        throw .provider("Couldn't read the sign-in service's configuration at \(issuer).")
    }

    private func get(_ url: URL) async throws(SignInError) -> (Data, Int) {
        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await session.data(for: request)
            return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
        } catch {
            throw .unreachable((error as? URLError)?.localizedDescription ?? "Network error")
        }
    }

    private enum TokenFailure: Error {
        case transport(String)
        case oauth(String, String?)
    }

    /// POSTs a form to the token endpoint.
    private func token(endpoint: URL, form: [(String, String)]) async -> Result<TokenResponse, TokenFailure> {
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.timeoutInterval = 30
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = Data(Self.formEncoded(form).utf8)
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            return .failure(.transport((error as? URLError)?.localizedDescription ?? "Network error"))
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if (200..<300).contains(status), let tokens = try? JSONDecoder().decode(TokenResponse.self, from: data) {
            return .success(tokens)
        }
        if let body = try? JSONDecoder().decode(OAuthErrorBody.self, from: data) {
            return .failure(.oauth(body.error, body.errorDescription))
        }
        return .failure(.transport("The sign-in service answered HTTP \(status)."))
    }

    /// `application/x-www-form-urlencoded` with every reserved character percent-encoded.
    static func formEncoded(_ form: [(String, String)]) -> String {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        func encode(_ text: String) -> String { text.addingPercentEncoding(withAllowedCharacters: allowed) ?? text }
        return form.map { "\(encode($0.0))=\(encode($0.1))" }.joined(separator: "&")
    }
}
