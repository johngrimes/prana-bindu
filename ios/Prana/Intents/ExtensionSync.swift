// Author: John Grimes

import AuthenticationServices
import PranaKit
import SwiftUI
import UIKit
import WatchConnectivity
import WidgetKit

/// Keeps the app's extensions in step with it: after signing in it authorizes the watch (a second sign-in, near-silent
/// as the provider remembers the browser) and sends the watch its own token set; signing out signs the watch out. It
/// also reloads the Forecast widget after sign-in, sign-out and whenever the write queue drains.
struct ExtensionSync: ViewModifier {
    @Environment(AppStore.self) private var store
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession

    func body(content: Content) -> some View {
        content
            .task {
                WatchCredentialSender.shared.activate(signedIn: store.isSignedIn)
                PranaShortcuts.updateAppShortcutParameters()
                // The server may have changed since the widget last loaded.
                WidgetCenter.shared.reloadAllTimelines()
            }
            #if DEBUG
                .task(id: store.isSignedIn) {
                    await addToInboxForUITests()
                    await shareForUITests()
                }
            #endif
            .onChange(of: store.isSignedIn) { _, signedIn in
                if signedIn {
                    Task { await signInWatch() }
                } else {
                    WatchCredentialSender.shared.sendSignOut()
                    ForecastWidgetCacheStore.shared().delete()
                }
                WidgetCenter.shared.reloadAllTimelines()
            }
            .onChange(of: store.writes.busy) { wasBusy, busy in
                if wasBusy && !busy { WidgetCenter.shared.reloadAllTimelines() }
            }
    }

    /// Authorizes the watch after signing in, when a watch with the app is paired. Best effort: a failure leaves the
    /// phone signed in and the watch asking for sign-in, with a toast pointing at Settings.
    private func signInWatch() async {
        #if DEBUG
            // UI tests sign in with injected tokens and can't answer the sign-in sheet.
            if ProcessInfo.processInfo.environment["PRANA_UITEST_ACCESS_TOKEN"] != nil { return }
        #endif
        guard WatchCredentialSender.shared.canSignInWatch, let origin = store.credentials?.origin else { return }
        if let message = await WatchCredentialSender.shared.signInWatch(
            origin: origin, authorize: WebSignIn.authorize(with: webAuthenticationSession))
        {
            store.toast(message, kind: .error)
        }
    }

    #if DEBUG
        /// UI tests can't run the App Shortcut in an unsigned simulator build (`linkd` rejects apps without a team), so
        /// they pass `PRANA_UITEST_ADD_TO_INBOX` and the app runs the intent's body once signed in, showing Siri's
        /// answer as a toast.
        private func addToInboxForUITests() async {
            guard store.isSignedIn, let text = ProcessInfo.processInfo.environment["PRANA_UITEST_ADD_TO_INBOX"] else { return }
            store.toast(await AddToInboxIntent.add(text))
        }

        /// UI tests share through the share extension from a share sheet the app presents itself, with the URL in
        /// `PRANA_UITEST_SHARE_URL`, so they don't depend on another app's UI (Safari's toolbar changes between iOS
        /// releases).
        private func shareForUITests() async {
            guard store.isSignedIn, let text = ProcessInfo.processInfo.environment["PRANA_UITEST_SHARE_URL"],
                let url = URL(string: text)
            else { return }
            // Let the shell settle before presenting over it.
            try? await Task.sleep(for: .seconds(1))
            let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
            guard var top = scene?.keyWindow?.rootViewController else { return }
            while let presented = top.presentedViewController { top = presented }
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = top.view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 1, height: 1)
            top.present(sheet, animated: true)
        }
    #endif
}

extension View {
    /// Keeps the watch's sign-in and the Forecast widget in step with the app.
    func syncsExtensions() -> some View { modifier(ExtensionSync()) }
}

/// The phone's side of WatchConnectivity: the watch's token set (or a sign-out) as the application context.
@MainActor
final class WatchCredentialSender: NSObject, WCSessionDelegate {
    static let shared = WatchCredentialSender()

    /// Sent once the session is active.
    private var pending: Credentials??

    /// Whether a paired watch has the app, so it can be signed in.
    var canSignInWatch: Bool {
        guard WCSession.isSupported() else { return false }
        let session = WCSession.default
        return session.activationState == .activated && session.isPaired && session.isWatchAppInstalled
    }

    /// Activates the session; when the phone is signed out, the watch is told to sign out too once it is active.
    func activate(signedIn: Bool) {
        guard WCSession.isSupported() else { return }
        if !signedIn { pending = .some(nil) }
        let session = WCSession.default
        session.delegate = self
        if session.activationState == .activated { flush() } else { session.activate() }
    }

    /// Authorizes the watch at `origin` (a second authorization with its own token set) and sends it the result. Nil
    /// on success, otherwise the message to show.
    func signInWatch(origin: URL, authorize: OAuthClient.Authorize) async -> String? {
        do {
            let credentials = try await OAuthClient().signIn(origin: origin, authorize: authorize)
            send(credentials)
            return nil
        } catch {
            return "Apple Watch isn't signed in (\(error.message)). Try again from Settings → Sign In on Apple Watch."
        }
    }

    /// Tells the watch to sign out.
    func sendSignOut() {
        send(nil)
    }

    private func send(_ credentials: Credentials?) {
        guard WCSession.isSupported() else { return }
        pending = .some(credentials)
        if WCSession.default.activationState == .activated { flush() }
    }

    private func flush() {
        guard case .some(let credentials) = pending else { return }
        let session = WCSession.default
        guard session.isPaired, session.isWatchAppInstalled else { return }
        do {
            try session.updateApplicationContext(CredentialSync.context(for: credentials, sentAt: .now))
            pending = nil
        } catch {
            // Kept pending: sent again on the next activation or change.
        }
    }

    nonisolated func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        Task { @MainActor in self.flush() }
    }

    nonisolated func sessionWatchStateDidChange(_ session: WCSession) {
        Task { @MainActor in self.flush() }
    }

    nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}

    nonisolated func sessionDidDeactivate(_ session: WCSession) {
        // A different watch was paired: activate again for it.
        session.activate()
    }
}
