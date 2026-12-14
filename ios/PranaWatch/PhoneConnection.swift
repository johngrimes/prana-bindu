// Author: John Grimes

import PranaKit
import SwiftUI
import WatchConnectivity

/// The watch's side of WatchConnectivity: receives the token set the phone authorized for the watch (or the phone's
/// sign-out) and keeps it in the watch's own Keychain. The watch refreshes the tokens itself afterwards.
@MainActor @Observable
final class PhoneConnection: NSObject, WCSessionDelegate {
    static let shared = PhoneConnection()

    /// The saved credentials, nil until the phone has sent them (or after the watch was signed out).
    private(set) var credentials: Credentials?
    @ObservationIgnored private let tokens = TokenManager.shared
    /// When the last applied context was sent; older contexts (given again on every activation) are ignored.
    private nonisolated static let lastAppliedKey = "credentialSyncSentAt"

    override init() {
        super.init()
        credentials = tokens.store.load()
    }

    /// Starts the session; the last context the phone sent is applied once it is active.
    func activate() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        session.delegate = self
        session.activate()
    }

    /// Reads the credentials again (a refresh may have rotated them, or a rejected refresh token deleted them).
    func reload() {
        credentials = tokens.store.load()
    }

    /// When the last applied context was sent, or nil when none has been.
    private nonisolated static var lastApplied: TimeInterval? {
        UserDefaults.standard.object(forKey: lastAppliedKey) as? TimeInterval
    }

    /// Applies an update unless a later one has been applied meanwhile.
    private func apply(_ update: CredentialSync.Update, sentAt: TimeInterval) {
        if let lastApplied = Self.lastApplied, sentAt <= lastApplied { return }
        update.apply(to: tokens.store)
        UserDefaults.standard.set(sentAt, forKey: Self.lastAppliedKey)
        reload()
    }

    nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        guard let (update, sentAt) = CredentialSync.update(from: session.receivedApplicationContext, after: Self.lastApplied) else { return }
        Task { @MainActor in self.apply(update, sentAt: sentAt) }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        guard let (update, sentAt) = CredentialSync.update(from: applicationContext, after: Self.lastApplied) else { return }
        Task { @MainActor in self.apply(update, sentAt: sentAt) }
    }
}
