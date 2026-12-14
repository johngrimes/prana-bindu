// Author: John Grimes

import Foundation
import Observation

/// The server-side part of the settings page (spec §6): the last import. Unlike settings, it waits for the server
/// (`AppStore.send`). Failures show the server's message as an error toast; a 401 signs out through the store.
@MainActor
@Observable
public final class AccountSettings {
    /// The last import run, or nil when there has been none (see `importLoaded`).
    public private(set) var lastImport: ImportRun?
    /// Whether the last import has been fetched.
    public private(set) var importLoaded = false

    private let store: AppStore

    /// Creates the model for a store.
    public init(store: AppStore) {
        self.store = store
    }

    /// Fetches the last import run.
    public func load() async {
        do {
            let last = try await store.send(Endpoints.lastImport())
            lastImport = last.run
            importLoaded = true
        } catch {
            // A 401 signs out through the store; a cancelled request means the page went away.
            if case .unauthorized = error { return }
            if error == .cancelled { return }
            store.toast(error.message, kind: .error)
        }
    }
}
