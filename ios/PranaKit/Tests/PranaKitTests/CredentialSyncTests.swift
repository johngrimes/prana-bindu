// Author: John Grimes

import Foundation
import Testing

@testable import PranaKit

/// The phone sends the watch its own token set as a WatchConnectivity application context; the watch keeps it in its
/// own Keychain, forgets it when the phone signs out, and ignores a context it has already applied (WatchConnectivity
/// hands the last one over again on every activation, which would undo the watch's own refreshes).
struct CredentialSyncTests {
    private let credentials = Credentials.test(
        URL(string: "https://tasks.example.com")!, accessToken: "watch-access", refreshToken: "watch-refresh",
        expiresAt: Date(timeIntervalSince1970: 1_800_000_000))
    private let sentAt = Date(timeIntervalSince1970: 1_790_000_000)

    @Test func signedInContextRoundTripsTheWholeTokenSet() throws {
        let context = CredentialSync.context(for: credentials, sentAt: sentAt)
        let received = try #require(CredentialSync.update(from: context, after: nil))
        #expect(received.update == .signedIn(credentials))
        #expect(received.sentAt == sentAt.timeIntervalSince1970)
    }

    @Test func signedOutContextClearsTheWatch() {
        let context = CredentialSync.context(for: nil, sentAt: sentAt)
        #expect(CredentialSync.update(from: context, after: nil)?.update == .signedOut)
    }

    @Test func aContextAlreadyAppliedIsIgnored() {
        let context = CredentialSync.context(for: credentials, sentAt: sentAt)
        #expect(CredentialSync.update(from: context, after: sentAt.timeIntervalSince1970) == nil)
        #expect(CredentialSync.update(from: context, after: sentAt.timeIntervalSince1970 + 1) == nil)
        #expect(CredentialSync.update(from: context, after: sentAt.timeIntervalSince1970 - 1)?.update == .signedIn(credentials))
    }

    @Test func anUnrelatedContextChangesNothing() {
        #expect(CredentialSync.update(from: [:], after: nil) == nil)
        #expect(CredentialSync.update(from: ["credentials": Data("nonsense".utf8), "sentAt": 1.0], after: nil) == nil)
    }

    @Test func applyingAnUpdateSavesOrDeletes() throws {
        let store = InMemoryCredentialStore()
        CredentialSync.Update.signedIn(credentials).apply(to: store)
        #expect(store.load() == credentials)
        CredentialSync.Update.signedOut.apply(to: store)
        #expect(store.load() == nil)
    }
}
