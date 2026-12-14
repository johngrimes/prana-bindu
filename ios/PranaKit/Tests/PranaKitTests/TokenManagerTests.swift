// Author: John Grimes

import Foundation
import Synchronization
import Testing

@testable import PranaKit

/// The shared token set stays fresh (spec §9 Auth): refreshed before it expires and once after a 401, with the rotated
/// refresh token saved; a rejected refresh token signs out; and refreshes are serialised (within a process and, through
/// the lock file, across processes), skipping the refresh when another holder of the lock already did it.
struct TokenManagerTests {
    /// A stub server that is its own provider: the API accepts only the current access token; the token endpoint
    /// rotates refresh tokens and rejects a reused one (`invalid_grant`), as the real providers do.
    final class Server: Sendable {
        struct State {
            var access = "access-1"
            var refresh = "refresh-1"
            var issued = 1
            var tokenRequests: [[String: String]] = []
            var apiAuthorizations: [String] = []
            var tokenFailure: StubResponse?
            /// The API rejects every token, including freshly refreshed ones.
            var apiRejectsAll = false
        }

        let state = Mutex(State())

        func handle(_ request: RecordedRequest) -> StubResponse {
            state.withLock { (state) -> StubResponse in
                if request.url.path() == "/token" {
                    let form = formFields(request.body)
                    state.tokenRequests.append(form)
                    if let failure = state.tokenFailure { return failure }
                    guard form["refresh_token"] == state.refresh else {
                        return .json(#"{"error":"invalid_grant","error_description":"Refresh token invalid or reused"}"#, status: 400)
                    }
                    state.issued += 1
                    state.access = "access-\(state.issued)"
                    state.refresh = "refresh-\(state.issued)"
                    return .json(#"{"access_token":"\#(state.access)","token_type":"Bearer","expires_in":3600,"refresh_token":"\#(state.refresh)"}"#)
                }
                let authorization = request.headers["Authorization"] ?? ""
                state.apiAuthorizations.append(authorization)
                guard !state.apiRejectsAll, authorization == "Bearer \(state.access)" else {
                    return .json(#"{"error":{"code":"invalid_token","message":"The access token has expired"}}"#, status: 401)
                }
                return .json(#"{"canUndo":false,"canRedo":false,"undoLabel":null,"redoLabel":null,"undoId":null,"redoId":null}"#)
            }
        }

        var tokenRequests: [[String: String]] { state.withLock { $0.tokenRequests } }
        var apiAuthorizations: [String] { state.withLock { $0.apiAuthorizations } }

        /// Makes the API accept only `access` (as if the token in hand had expired).
        func rotateAccess(to access: String) { state.withLock { $0.access = access } }
    }

    private let now = Date(timeIntervalSince1970: 1_793_880_000)

    private func setUp(
        expiresIn: TimeInterval? = 3600, refreshToken: String? = "refresh-1", lock: RefreshLock = .none
    ) -> (Server, URL, InMemoryCredentialStore, TokenManager) {
        let now = self.now
        let server = Server()
        let origin = StubURLProtocol.register { server.handle($0) }
        let store = InMemoryCredentialStore(
            .test(origin, accessToken: "access-1", refreshToken: refreshToken, expiresAt: expiresIn.map { now.addingTimeInterval($0) }))
        let manager = TokenManager(store: store, lock: lock, session: StubURLProtocol.session(), now: { now })
        return (server, origin, store, manager)
    }

    private func client(_ origin: URL, _ manager: TokenManager) -> APIClient {
        APIClient(origin: origin, tokens: manager, session: StubURLProtocol.session())
    }

    @Test func anAccessTokenAboutToExpireIsRefreshedFirstAndTheRotatedRefreshTokenSaved() async throws {
        // Arrange: 30 s left.
        let (server, origin, store, manager) = setUp(expiresIn: 30)
        server.rotateAccess(to: "access-2")
        // Act
        _ = try await client(origin, manager).send(Endpoints.history())
        // Assert
        #expect(server.tokenRequests == [["grant_type": "refresh_token", "refresh_token": "refresh-1", "client_id": "prana-native", "resource": origin.absoluteString]])
        #expect(server.apiAuthorizations == ["Bearer access-2"])
        let saved = try #require(store.load())
        #expect(saved.accessToken == "access-2")
        #expect(saved.refreshToken == "refresh-2")
        #expect(saved.expiresAt == now.addingTimeInterval(3600))
    }

    @Test func aFreshAccessTokenIsSentWithoutARefresh() async throws {
        let (server, origin, _, manager) = setUp()
        _ = try await client(origin, manager).send(Endpoints.history())
        #expect(server.tokenRequests.isEmpty)
        #expect(server.apiAuthorizations == ["Bearer access-1"])
    }

    @Test func a401RefreshesOnceAndRetries() async throws {
        // Arrange: the provider has revoked the access token early.
        let (server, origin, store, manager) = setUp()
        server.rotateAccess(to: "access-2")
        // Act
        _ = try await client(origin, manager).send(Endpoints.history())
        // Assert
        #expect(server.tokenRequests.count == 1)
        #expect(server.apiAuthorizations == ["Bearer access-1", "Bearer access-2"])
        #expect(store.load()?.refreshToken == "refresh-2")
    }

    @Test func a401AfterTheRefreshIsNotRetriedAgain() async throws {
        let (server, origin, _, manager) = setUp()
        server.state.withLock { $0.apiRejectsAll = true }
        await #expect(throws: APIError.unauthorized(message: "The access token has expired")) {
            _ = try await client(origin, manager).send(Endpoints.history())
        }
        #expect(server.tokenRequests.count == 1)
        #expect(server.apiAuthorizations.count == 2)
    }

    @Test func aRejectedRefreshTokenSignsOut() async throws {
        // Arrange: another device used the refresh token (or it was revoked).
        let (server, origin, store, manager) = setUp()
        server.rotateAccess(to: "access-9")
        server.state.withLock { $0.refresh = "refresh-9" }
        // Act / Assert
        await #expect(throws: APIError.unauthorized(message: TokenManager.signedOutMessage)) {
            _ = try await client(origin, manager).send(Endpoints.history())
        }
        #expect(server.tokenRequests.count == 1)
        #expect(store.load() == nil)
        // Signed out: nothing more is sent.
        await #expect(throws: APIError.unauthorized(message: TokenManager.signedOutMessage)) {
            _ = try await client(origin, manager).send(Endpoints.history())
        }
        #expect(server.tokenRequests.count == 1)
    }

    @MainActor
    @Test func theAppStoreShowsSignInWithAMessageWhenTheRefreshTokenIsRejected() async throws {
        let (server, origin, store, _) = setUp()
        server.rotateAccess(to: "access-9")
        server.state.withLock { $0.refresh = "refresh-9" }
        let now = self.now
        let app = AppStore(credentialStore: store, session: StubURLProtocol.session(), refreshLock: .none, now: { now })
        await app.load(.inbox)
        #expect(!app.isSignedIn)
        #expect(app.signInMessage == "Signed out: sign in again")
        #expect(app.lastOrigin == origin)
        #expect(store.load() == nil)
    }

    @Test func aTokenAlreadyRefreshedByAnotherHolderOfTheLockIsUsedWithoutARefresh() async throws {
        // Arrange: another process refreshed while this one still held access-1.
        let (server, origin, store, manager) = setUp()
        try store.save(.test(origin, accessToken: "access-2", refreshToken: "refresh-2", expiresAt: now.addingTimeInterval(3600)))
        // Act
        let result = await manager.refreshed(replacing: "access-1")
        // Assert
        #expect(try result.get().accessToken == "access-2")
        #expect(server.tokenRequests.isEmpty)
    }

    @Test func concurrentRefreshesInOneProcessRefreshOnce() async throws {
        let (server, _, _, manager) = setUp()
        async let first = manager.refreshed(replacing: "access-1")
        async let second = manager.refreshed(replacing: "access-1")
        let (a, b) = await (first, second)
        #expect(try a.get().accessToken == "access-2")
        #expect(try b.get().accessToken == "access-2")
        #expect(server.tokenRequests.count == 1)
    }

    @Test func managersSharingTheLockFileRefreshOnce() async throws {
        // Two managers stand in for two processes (the app and its widget): only the file lock serialises them, and a
        // second refresh with the rotated-away refresh token would be rejected.
        let lock = RefreshLock(url: FileManager.default.temporaryDirectory.appending(path: "refresh-\(UUID().uuidString).lock"))
        defer { try? FileManager.default.removeItem(at: lock.url!) }
        let (server, _, store, app) = setUp(lock: lock)
        let now = self.now
        let widget = TokenManager(store: store, lock: lock, session: StubURLProtocol.session(), now: { now })
        async let first = app.refreshed(replacing: "access-1")
        async let second = widget.refreshed(replacing: "access-1")
        let (a, b) = await (first, second)
        #expect(try a.get().accessToken == "access-2")
        #expect(try b.get().accessToken == "access-2")
        #expect(server.tokenRequests.count == 1)
        #expect(store.load()?.refreshToken == "refresh-2")
    }

    @Test func anUnreachableProviderKeepsUsingATokenThatHasNotExpired() async throws {
        let (server, _, store, manager) = setUp(expiresIn: 30)
        server.state.withLock { $0.tokenFailure = StubResponse(failure: .notConnectedToInternet) }
        #expect(try await manager.credentials().get().accessToken == "access-1")
        #expect(store.load()?.refreshToken == "refresh-1")
    }

    @Test func anUnreachableProviderWithAnExpiredTokenFailsWithoutSigningOut() async throws {
        let (server, _, store, manager) = setUp(expiresIn: -10)
        server.state.withLock { $0.tokenFailure = StubResponse(failure: .notConnectedToInternet) }
        let result = await manager.credentials()
        guard case .failure(.transport) = result else {
            Issue.record("expected a transport failure, got \(result)")
            return
        }
        #expect(store.load() != nil)
    }

    @Test func withoutARefreshTokenA401SignsOut() async throws {
        let (server, origin, store, manager) = setUp(refreshToken: nil)
        server.rotateAccess(to: "access-2")
        await #expect(throws: APIError.unauthorized(message: TokenManager.signedOutMessage)) {
            _ = try await client(origin, manager).send(Endpoints.history())
        }
        #expect(server.tokenRequests.isEmpty)
        #expect(store.load() == nil)
    }

    @Test func aRefreshAnswerWithoutARefreshTokenKeepsTheOldOne() {
        let credentials = Credentials.test(URL(string: "https://t.example")!, accessToken: "a1", refreshToken: "r1")
        let next = credentials.refreshed(with: TokenResponse(accessToken: "a2", expiresIn: 60, refreshToken: nil), now: now)
        #expect(next.accessToken == "a2" && next.refreshToken == "r1" && next.expiresAt == now.addingTimeInterval(60))
        #expect(next.expiresSoon(at: now.addingTimeInterval(1)))
        #expect(!next.expiresSoon(at: now.addingTimeInterval(-1)))
        #expect(!next.isExpired(at: now.addingTimeInterval(59)))
        #expect(next.isExpired(at: now.addingTimeInterval(60)))
    }
}
