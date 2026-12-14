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
    <main className="flex min-h-full items-center justify-center bg-bg px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <Logo size={56} />
          <p className="text-sm font-semibold tracking-wide text-muted">prana-bindu</p>
          <h1 className="text-2xl font-semibold">{error ? "Not signed in" : "Signed out"}</h1>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-sm">
          <a className="pb-btn pb-btn-primary w-full min-h-[48px] text-base" href={signInUrl(returnTo)}>
            <Icon name="key" />
            Sign in
          </a>
          {error && (
            <p role="alert" className="mt-4 text-sm text-danger">
              {ERRORS[error] ?? ERRORS.failed}
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
