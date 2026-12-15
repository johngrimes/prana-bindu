import { useSearchParams } from "react-router";
import { Icon, Logo } from "../components/Icons";

/** Starts browser sign-in: the server redirects to the OAuth server and back to `returnTo` afterwards. */
export function signInUrl(returnTo: string): string {
  return `/api/v1/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
}

/** Messages for `/login?error=…` (the server's `LoginErrorCode`). */
const ERRORS: Record<string, string> = {
  access_denied: "Sign-in was cancelled.",
  forbidden: "This account is not allowed to use prana-bindu.",
  idp_unavailable: "The sign-in server could not be reached. Try again later.",
  failed: "Sign-in failed. Try again.",
};

/** Shown after signing out or a failed sign-in; everywhere else an unauthenticated visit goes straight to the OAuth server. */
export function LoginPage() {
  const [params] = useSearchParams();
  const error = params.get("error");
  const returnTo = params.get("returnTo") ?? "/";
  return (
    <main className="gambol-auth" id="main" tabIndex={-1}>
      <div className="gambol-auth-panel">
        <div className="gambol-auth-brand">
          <span className="gambol-brand-mark">
            <Logo />
          </span>
          <h1>{error ? "Not signed in" : "Signed out"}</h1>
          <p>prana-bindu</p>
        </div>
        <div className="gambol-card">
          <div className="gambol-card-body">
            <a className="gambol-btn gambol-btn-primary gambol-btn-lg gambol-btn-block" href={signInUrl(returnTo)}>
              <Icon name="key" />
              Sign in
            </a>
            {error && (
              <div role="alert" className="gambol-alert gambol-alert-danger">
                <Icon name="help" />
                <div className="gambol-alert-body">
                  <span className="gambol-alert-title">{ERRORS[error] ?? ERRORS.failed}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
