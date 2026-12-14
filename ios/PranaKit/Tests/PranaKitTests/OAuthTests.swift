// Author: John Grimes

import Foundation
import Synchronization
import Testing

@testable import PranaKit

/// The form fields of a URL-encoded body.
func formFields(_ body: Data) -> [String: String] {
    var components = URLComponents()
    components.percentEncodedQuery = String(decoding: body, as: UTF8.self)
    return Dictionary((components.queryItems ?? []).map { ($0.name, $0.value ?? "") }) { _, last in last }
}

/// Sign-in through the server's OAuth provider (spec §9 Auth): the server's auth configuration, provider discovery,
/// an authorization request with PKCE (S256), `state` and `resource`, and the code exchange.
struct OAuthTests {
    /// A stub server that is also its own provider (issuer = origin), recording token requests.
    final class Provider: Sendable {
        let clientId: String?
        let openIDDiscovery: Bool
        let tokenRequests = Mutex<[[String: String]]>([])
        /// The stub origin, known once registered.
        let origin = Mutex<String>("")

        init(clientId: String? = "prana-native", openIDDiscovery: Bool = true) {
            self.clientId = clientId
            self.openIDDiscovery = openIDDiscovery
        }

        func handle(_ request: RecordedRequest) -> StubResponse {
            let origin = self.origin.withLock { $0 }
            switch (request.method, request.url.path()) {
            case ("GET", "/api/v1/auth/config"):
                let client = clientId.map { "\"\($0)\"" } ?? "null"
                return .json(#"{"issuer":"\#(origin)","clientId":\#(client),"resource":"\#(origin)","scopes":"openid offline_access"}"#)
            case ("GET", "/.well-known/openid-configuration") where openIDDiscovery,
                ("GET", "/.well-known/oauth-authorization-server"):
                return .json(
                    #"{"issuer":"\#(origin)","authorization_endpoint":"\#(origin)/authorize","token_endpoint":"\#(origin)/token"}"#)
            case ("POST", "/token"):
                tokenRequests.withLock { $0.append(formFields(request.body)) }
                return .json(#"{"access_token":"access-1","token_type":"Bearer","expires_in":3600,"refresh_token":"refresh-1","scope":"openid offline_access"}"#)
            default:
                return .json(#"{"error":"not_found"}"#, status: 404)
            }
        }
    }

    private let now = Date(timeIntervalSince1970: 1_793_880_000)

    private func register(_ provider: Provider) -> URL {
        let origin = StubURLProtocol.register { provider.handle($0) }
        provider.origin.withLock { $0 = origin.absoluteString }
        return origin
    }

    /// An authorize step that answers with a code and the request's state, recording the URL it was given.
    /// The URL an authorize step was given.
    final class Seen: Sendable {
        let url = Mutex<URL?>(nil)
    }

    private func approving(_ seen: Seen, code: String = "code-1") -> OAuthClient.Authorize {
        { url in
            seen.url.withLock { $0 = url }
            let state = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "state" }?.value ?? ""
            return URL(string: "\(OAuth.redirectURI)?code=\(code)&state=\(state)")!
        }
    }

    @Test func pkceChallengeIsTheS256OfTheVerifier() {
        // RFC 7636 appendix B.
        let pkce = PKCE(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        #expect(pkce.challenge == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
        let fresh = PKCE.generate()
        #expect(fresh.verifier.count == 43)
        #expect(fresh.verifier.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" })
        #expect(fresh != PKCE.generate())
    }

    @Test func authorizationURLCarriesClientRedirectScopeStatePKCEAndResource() throws {
        let pkce = PKCE(verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        let request = AuthorizationRequest(
            endpoint: URL(string: "https://idp.example/authorize")!, clientId: "prana-native", scopes: "openid offline_access",
            resource: "https://tasks.example.com", issuer: "https://idp.example", state: "st+te", pkce: pkce)
        let components = try #require(URLComponents(url: request.url, resolvingAgainstBaseURL: false))
        #expect(components.host == "idp.example" && components.path == "/authorize")
        let items = Dictionary((components.queryItems ?? []).map { ($0.name, $0.value ?? "") }) { _, last in last }
        #expect(
            items == [
                "response_type": "code", "client_id": "prana-native", "redirect_uri": "au.id.grimes.prana-bindu:/oauth/callback",
                "scope": "openid offline_access", "state": "st+te", "code_challenge": "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
                "code_challenge_method": "S256", "resource": "https://tasks.example.com",
            ])
        // A literal `+` would read as a space.
        #expect(components.percentEncodedQuery?.contains("state=st%2Bte") == true)
    }

    @Test func theCallbackYieldsTheCodeOnlyForTheSameStateAndIssuer() throws {
        let request = AuthorizationRequest(
            endpoint: URL(string: "https://idp.example/authorize")!, clientId: "c", scopes: "openid", resource: "r",
            issuer: "https://idp.example", state: "s1")
        let base = OAuth.redirectURI
        #expect(try request.code(from: URL(string: "\(base)?code=abc&state=s1&iss=https://idp.example")!) == "abc")
        #expect(throws: SignInError.self) { try request.code(from: URL(string: "\(base)?code=abc&state=other")!) }
        #expect(throws: SignInError.self) { try request.code(from: URL(string: "\(base)?code=abc&state=s1&iss=https://evil.example")!) }
        #expect(throws: SignInError.provider("Consent required")) {
            try request.code(from: URL(string: "\(base)?error=consent_required&error_description=Consent%20required&state=s1")!)
        }
        #expect(throws: SignInError.self) { try request.code(from: URL(string: "\(base)?state=s1")!) }
    }

    @Test func decodesATokenResponse() throws {
        let json = #"{"access_token":"a","token_type":"Bearer","expires_in":300,"refresh_token":"r","id_token":"x","scope":"openid offline_access"}"#
        let tokens = try JSONDecoder().decode(TokenResponse.self, from: Data(json.utf8))
        #expect(tokens == TokenResponse(accessToken: "a", expiresIn: 300, refreshToken: "r", scope: "openid offline_access"))
        let bare = try JSONDecoder().decode(TokenResponse.self, from: Data(#"{"access_token":"a"}"#.utf8))
        #expect(bare.refreshToken == nil && bare.expiresIn == nil)
    }

    @Test func signInDiscoversAuthorizesAndRedeemsTheCodeWithTheVerifierAndResource() async throws {
        // Arrange
        let provider = Provider()
        let origin = register(provider)
        let seen = Seen()
        let now = self.now
        // Act
        let credentials = try await OAuthClient(session: StubURLProtocol.session()).signIn(
            origin: origin, now: { now }, authorize: approving(seen))
        // Assert
        let authorizeURL = try #require(seen.url.withLock { $0 })
        #expect(authorizeURL.absoluteString.hasPrefix("\(origin.absoluteString)/authorize?"))
        let challenge = URLComponents(url: authorizeURL, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "code_challenge" }?.value
        let exchange = try #require(provider.tokenRequests.withLock { $0 }.first)
        #expect(exchange["grant_type"] == "authorization_code")
        #expect(exchange["code"] == "code-1")
        #expect(exchange["redirect_uri"] == OAuth.redirectURI)
        #expect(exchange["client_id"] == "prana-native")
        #expect(exchange["resource"] == origin.absoluteString)
        #expect(PKCE(verifier: try #require(exchange["code_verifier"])).challenge == challenge)
        #expect(
            credentials
                == Credentials(
                    origin: origin, accessToken: "access-1", refreshToken: "refresh-1", expiresAt: now.addingTimeInterval(3600),
                    tokenEndpoint: origin.appending(path: "token"), clientId: "prana-native", resource: origin.absoluteString))
    }

    @Test func discoveryFallsBackToOAuthServerMetadata() async throws {
        let origin = register(Provider(openIDDiscovery: false))
        let (_, metadata) = try await OAuthClient(session: StubURLProtocol.session()).discover(origin: origin)
        #expect(metadata.tokenEndpoint == origin.appending(path: "token"))
    }

    @Test func aServerWithoutAPublicClientIsNotSetUpForAppSignIn() async {
        let origin = register(Provider(clientId: nil))
        let seen = Seen()
        await #expect(throws: SignInError.notSetUp) {
            _ = try await OAuthClient(session: StubURLProtocol.session()).signIn(origin: origin, authorize: approving(seen))
        }
        #expect(seen.url.withLock { $0 } == nil)
        #expect(SignInError.notSetUp.message == "This server isn't set up for app sign-in.")
    }

    @Test func closingTheSheetCancelsWithoutAnExchange() async {
        let provider = Provider()
        let origin = register(provider)
        await #expect(throws: SignInError.cancelled) {
            _ = try await OAuthClient(session: StubURLProtocol.session()).signIn(origin: origin) { _ in throw SignInError.cancelled }
        }
        #expect(provider.tokenRequests.withLock { $0 }.isEmpty)
    }

    @Test func anUnreachableServerSaysSo() async {
        let origin = StubURLProtocol.register { _ in StubResponse(failure: .cannotConnectToHost) }
        do {
            _ = try await OAuthClient(session: StubURLProtocol.session()).signIn(origin: origin) { $0 }
            Issue.record("expected an error")
        } catch {
            guard case .unreachable = error else { Issue.record("wrong error \(error)"); return }
            #expect(error.message.hasPrefix("Couldn't reach the server"))
        }
    }

    @Test func formBodiesEncodeReservedCharacters() {
        #expect(OAuthClient.formEncoded([("a", "x y+z/&="), ("b", "https://t.example")]) == "a=x%20y%2Bz%2F%26%3D&b=https%3A%2F%2Ft.example")
    }
}
