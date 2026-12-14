// Author: John Grimes

import Foundation
import Synchronization
import Testing

@testable import PranaKit

/// The last import on the settings page, against a stubbed server. It waits for the server (no instant writes), as
/// the web app's settings page does.
@MainActor
struct AccountSettingsTests {
    /// A tiny server answering `GET /import/last`.
    final class ImportServer: Sendable {
        let failNext = Mutex<StubResponse?>(nil)

        func handle(_ request: RecordedRequest) -> StubResponse {
            if let failure = failNext.withLock({ f -> StubResponse? in defer { f = nil }; return f }) { return failure }
            if request.method == "GET" && request.url.path() == "/api/v1/import/last" {
                return .json(
                    #"{"run":{"id":1,"importedAt":"2026-01-02T03:04:00.000Z","source":"/tmp/a.ofocus","appId":null,"appVersion":"4.5","counts":{"tasks":10,"tags":3},"warnings":["w1"]}}"#)
            }
            return .json(#"{"error":{"code":"not_found","message":"Not found"}}"#, status: 404)
        }
    }

    let server = ImportServer()

    func makeAccount() -> (AccountSettings, AppStore) {
        let server = self.server
        let origin = StubURLProtocol.register { server.handle($0) }
        let store = AppStore(credentialStore: InMemoryCredentialStore(.test(origin)), session: StubURLProtocol.session())
        return (AccountSettings(store: store), store)
    }

    @Test func loadingFetchesTheLastImport() async {
        let (account, _) = makeAccount()
        await account.load()
        #expect(account.lastImport?.source == "/tmp/a.ofocus")
        #expect(account.lastImport?.warnings == ["w1"])
        #expect(account.importLoaded)
    }

    @Test func aFailedLoadToastsTheServerMessage() async {
        let (account, store) = makeAccount()
        server.failNext.withLock { $0 = .json(#"{"error":{"code":"boom","message":"Database busy"}}"#, status: 500) }
        await account.load()
        #expect(!account.importLoaded)
        #expect(store.toasts.map(\.message) == ["Database busy"])
    }

    @Test func loadingInACancelledTaskShowsNoToast() async {
        // The settings page went away (or was replaced) while it loaded.
        let (account, store) = makeAccount()
        let load = Task { @MainActor in
            withUnsafeCurrentTask { $0?.cancel() }
            await account.load()
        }
        await load.value
        await settle()
        #expect(store.toasts.isEmpty)
    }
}
