// Author: John Grimes

import Foundation
import Synchronization

/// Where an `APIClient` gets its bearer token.
public protocol AccessTokenSource: Sendable {
    /// A token to send now (refreshed first when it is about to expire).
    func accessToken() async throws(APIError) -> String
    /// A token to retry with after the server rejected `rejected` (401), or nil when this source can't refresh.
    func accessToken(replacing rejected: String) async throws(APIError) -> String?
}

/// One token that is never refreshed (checking a token at sign-in, tests).
public struct FixedAccessToken: AccessTokenSource {
    public let token: String

    /// Wraps `token`.
    public init(_ token: String) {
        self.token = token
    }

    public func accessToken() async throws(APIError) -> String { token }
    public func accessToken(replacing rejected: String) async throws(APIError) -> String? { nil }
}

/// An exclusive file lock (`flock`) that serialises token refreshes across the processes sharing the token set (the
/// app, its widget, share extension and intents), on a file in the App Group container. Without a file (the watch,
/// tests) refreshes are only serialised within the process.
public struct RefreshLock: Sendable {
    /// The lock file, or nil for none.
    public let url: URL?

    /// A lock on `url` (nil: none).
    public init(url: URL?) {
        self.url = url
    }

    /// No cross-process lock.
    public static let none = RefreshLock(url: nil)

    /// The lock file in the App Group container, or none when the build has no App Group (the watch, tests).
    public static func shared(bundle: Bundle = .main) -> RefreshLock {
        RefreshLock(url: AppGroup.containerURL(bundle: bundle)?.appending(path: "token-refresh.lock"))
    }

    /// Takes the lock, waiting (off the cooperative thread pool) while another process holds it. The lock follows the
    /// open file, not the thread, so it may be released from another thread.
    func acquire() async -> Held {
        guard let path = url?.path(percentEncoded: false) else { return Held(descriptor: -1) }
        let descriptor: Int32 = await withCheckedContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                let fd = open(path, O_RDWR | O_CREAT | O_CLOEXEC, 0o644)
                // A lock that can't be opened leaves refreshes serialised within this process only.
                if fd >= 0 && flock(fd, LOCK_EX) != 0 {
                    close(fd)
                    continuation.resume(returning: -1)
                    return
                }
                continuation.resume(returning: fd)
            }
        }
        return Held(descriptor: descriptor)
    }

    /// A held lock; `release()` unlocks it.
    struct Held {
        let descriptor: Int32

        func release() {
            guard descriptor >= 0 else { return }
            flock(descriptor, LOCK_UN)
            close(descriptor)
        }
    }
}

/// Keeps the shared token set fresh (spec §9 Auth). The access token is refreshed when less than a minute is left and
/// when the server rejects it (once per request). Refreshes are serialised within the process, and across processes
/// by `RefreshLock`: take the lock, read the store again, and refresh only when the stored access token is still the
/// stale one (otherwise another process already refreshed: use its token). The provider rotates refresh tokens, so
/// the new set is saved before the lock is released. A rejected refresh token deletes the credentials: signed out.
public final class TokenManager: AccessTokenSource {
    /// Shown when a refresh found the user signed out.
    public static let signedOutMessage = "Signed out: sign in again"

    /// The shared token set of the app and its extensions (Keychain access group plus App Group lock).
    public static let shared = TokenManager(store: KeychainCredentialStore())

    public let store: any CredentialStore
    private let lock: RefreshLock
    private let client: OAuthClient
    private let now: @Sendable () -> Date
    /// The last refresh queued in this process; the next one runs after it.
    private let tail = Mutex<Task<Void, Never>?>(nil)

    /// Creates a manager for the token set in `store`.
    public init(
        store: any CredentialStore, lock: RefreshLock = .shared(), session: URLSession = .shared,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.store = store
        self.lock = lock
        client = OAuthClient(session: session)
        self.now = now
    }

    /// The saved credentials, refreshed first when the access token expires within a minute. A refresh that can't
    /// reach the provider still returns the current credentials while their access token has not expired.
    public func credentials() async -> Result<Credentials, TokenRefreshError> {
        guard let current = store.load() else { return .failure(.signedOut) }
        guard current.expiresSoon(at: now()) else { return .success(current) }
        let result = await refreshed(replacing: current.accessToken)
        if case .failure(.transport) = result, !current.isExpired(at: now()) { return .success(current) }
        return result
    }

    /// Fresh credentials after `stale` (an access token) stopped working: another process's newer token when there is
    /// one, otherwise the result of refreshing.
    public func refreshed(replacing stale: String) async -> Result<Credentials, TokenRefreshError> {
        let next = tail.withLock { tail -> Task<Result<Credentials, TokenRefreshError>, Never> in
            let previous = tail
            let next = Task { [self] in
                await previous?.value
                return await refreshHoldingLock(replacing: stale)
            }
            tail = Task { _ = await next.value }
            return next
        }
        return await next.value
    }

    private func refreshHoldingLock(replacing stale: String) async -> Result<Credentials, TokenRefreshError> {
        let held = await lock.acquire()
        defer { held.release() }
        guard let current = store.load() else { return .failure(.signedOut) }
        if current.accessToken != stale { return .success(current) }
        switch await client.refresh(current) {
        case .success(let tokens):
            let next = current.refreshed(with: tokens, now: now())
            // A save that fails keeps this process signed in; the others sign in again once the old refresh token is
            // rejected.
            try? store.save(next)
            return .success(next)
        case .failure(.signedOut):
            store.delete()
            return .failure(.signedOut)
        case .failure(let error):
            return .failure(error)
        }
    }

    // MARK: AccessTokenSource

    public func accessToken() async throws(APIError) -> String {
        try Self.token(await credentials())
    }

    public func accessToken(replacing rejected: String) async throws(APIError) -> String? {
        try Self.token(await refreshed(replacing: rejected))
    }

    private static func token(_ result: Result<Credentials, TokenRefreshError>) throws(APIError) -> String {
        switch result {
        case .success(let credentials): return credentials.accessToken
        case .failure(.signedOut): throw .unauthorized(message: signedOutMessage)
        case .failure(.transport(let reason)): throw .transport(reason)
        }
    }
}
