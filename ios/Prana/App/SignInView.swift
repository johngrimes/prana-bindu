// Author: John Grimes

import AuthenticationServices
import PranaKit
import SwiftUI

/// Sign-in (spec §9 Auth): the server's address only. The app reads the server's sign-in settings, opens its OAuth
/// provider's page, and checks the tokens it gets with `GET /api/v1/auth/session` before saving them to the Keychain.
struct SignInView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var origin = ""
    @State private var error: String?
    @State private var signingIn = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Server", text: $origin, prompt: Text("https://tasks.example.org"))
                        .textContentType(.URL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .onSubmit { Task { await signIn() } }
                        .accessibilityIdentifier("signIn.origin")
                } footer: {
                    Text("Sign In opens your server's sign-in page.")
                }
                if let message = error ?? store.signInMessage {
                    Section {
                        Label(message, systemImage: "exclamationmark.triangle")
                            .foregroundStyle(.red)
                            .accessibilityIdentifier("signIn.error")
                    }
                }
                Section {
                    Button {
                        Task { await signIn() }
                    } label: {
                        HStack {
                            Text("Sign In")
                            if signingIn {
                                Spacer()
                                ProgressView()
                            }
                        }
                    }
                    .disabled(signingIn || origin.trimmingCharacters(in: .whitespaces).isEmpty)
                    .accessibilityIdentifier("signIn.submit")
                }
            }
            .navigationTitle("Prana")
            .onAppear {
                // Signed out (e.g. "Signed out: sign in again"): offer the server that was in use again.
                if let last = store.lastOrigin { origin = last.absoluteString }
            }
        }
    }

    private func signIn() async {
        guard !signingIn else { return }
        guard let url = Credentials.origin(from: origin) else {
            error = "Enter the server's address, e.g. https://tasks.example.org."
            return
        }
        signingIn = true
        defer { signingIn = false }
        do {
            try await store.signIn(origin: url, authorize: WebSignIn.authorize(with: webAuthenticationSession))
            error = nil
        } catch {
            self.error = error.message
        }
    }
}
