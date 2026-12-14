// Author: John Grimes

import AuthenticationServices
import PranaKit
import SwiftUI

/// Opens the OAuth provider's sign-in page in the system's web authentication sheet.
enum WebSignIn {
    /// Authorization through `session`, ending at the app's callback scheme. The sheet shares Safari's cookies (not
    /// ephemeral), so the provider's session makes the second authorization (for the watch) near-silent. Closing the
    /// sheet throws `SignInError.cancelled`.
    static func authorize(with session: WebAuthenticationSession) -> OAuthClient.Authorize {
        { url in
            do {
                return try await session.authenticate(
                    using: url, callback: .customScheme(OAuth.callbackScheme), preferredBrowserSession: .shared,
                    additionalHeaderFields: [:])
            } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
                throw SignInError.cancelled
            }
        }
    }
}
