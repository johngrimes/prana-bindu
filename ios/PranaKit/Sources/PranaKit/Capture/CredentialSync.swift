// Author: John Grimes

import Foundation

/// The WatchConnectivity application context through which the phone gives the watch its own token set (the watch
/// then sends requests and refreshes its tokens itself). After signing in, the phone authorizes a second time for the
/// watch and sends that token set; it sends a sign-out when it signs out.
public enum CredentialSync {
    /// What a received context asks the watch to do.
    public enum Update: Sendable, Hashable {
        case signedIn(Credentials)
        case signedOut

        /// Saves or deletes the credentials in `store`.
        public func apply(to store: some CredentialStore) {
            switch self {
            case .signedIn(let credentials): try? store.save(credentials)
            case .signedOut: store.delete()
            }
        }
    }

    private static let credentialsKey = "credentials"
    private static let signedOutKey = "signedOut"
    private static let sentAtKey = "sentAt"

    /// The context the phone sends at `sentAt`: the watch's token set, or a signed-out marker. The time also makes
    /// each context differ from the last (WatchConnectivity drops an equal one).
    public static func context(for credentials: Credentials?, sentAt: Date) -> [String: Any] {
        var context: [String: Any] = [sentAtKey: sentAt.timeIntervalSince1970]
        if let credentials, let data = try? JSONEncoder().encode(credentials) {
            context[credentialsKey] = data
        } else {
            context[signedOutKey] = true
        }
        return context
    }

    /// The update a received context asks for and when it was sent, or nil when it carries neither credentials nor a
    /// sign-out, or was sent no later than `lastApplied` (the watch is given the last context again whenever its
    /// session activates; applying it again would replace tokens the watch has since refreshed).
    public static func update(from context: [String: Any], after lastApplied: TimeInterval?) -> (update: Update, sentAt: TimeInterval)? {
        let sentAt = context[sentAtKey] as? TimeInterval ?? 0
        if let lastApplied, sentAt <= lastApplied { return nil }
        if context[signedOutKey] as? Bool == true { return (.signedOut, sentAt) }
        guard let data = context[credentialsKey] as? Data, let credentials = try? JSONDecoder().decode(Credentials.self, from: data)
        else { return nil }
        return (.signedIn(credentials), sentAt)
    }
}
