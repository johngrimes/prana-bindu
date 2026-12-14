// Author: John Grimes

import PranaKit
import SwiftUI

/// The Prana app: the sign-in screen until credentials are present, then the shell.
@main
struct PranaApp: App {
    @State private var store: AppStore
    @State private var navigator = Navigator()

    init() {
        _store = State(initialValue: AppStore(credentialStore: KeychainCredentialStore()))
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if store.isSignedIn {
                    RootView()
                } else {
                    SignInView()
                }
            }
            .overlay(alignment: .bottom) { ToastOverlay() }
            #if DEBUG
                .overlay(alignment: .bottomLeading) { UITestDragSource() }
            #endif
            .syncsExtensions()
            .preferredColorScheme(store.settings.theme.colorScheme)
            .environment(store)
            .environment(navigator)
            .task { await signInForUITests() }
            .onOpenURL { url in
                switch OpenedURL(url) {
                case .app(let link): navigator.open(link)
                case .browser(let url): UIApplication.shared.open(url)
                case nil: break
                }
            }
        }
        .commands { ShellCommands(store: store, navigator: navigator) }
    }

    /// UI tests pass a server and a token set minted by the test provider in the launch environment, so each run
    /// starts signed in without the provider's sign-in sheet (debug builds only). The token endpoint, client and
    /// resource are discovered from the server as at a real sign-in.
    private func signInForUITests() async {
        #if DEBUG
            let environment = ProcessInfo.processInfo.environment
            guard let originText = environment["PRANA_UITEST_ORIGIN"], let accessToken = environment["PRANA_UITEST_ACCESS_TOKEN"],
                let origin = Credentials.origin(from: originText)
            else { return }
            let tokens = TokenResponse(
                accessToken: accessToken, expiresIn: environment["PRANA_UITEST_EXPIRES_IN"].flatMap { Int($0) },
                refreshToken: environment["PRANA_UITEST_REFRESH_TOKEN"])
            guard let credentials = try? await OAuthClient().credentials(origin: origin, tokens: tokens, now: .now) else { return }
            try? await store.signIn(credentials)
        #endif
    }
}

extension Settings.Theme {
    /// The colour scheme for this theme (nil follows the system).
    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}
