export type SignUpOutcome =
  | "signed_in"
  | "needs_email_confirmation"
  | "already_registered_unconfirmed";

export function normalizeAuthEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function classifySignUpOutcome(data: {
  user?: { identities?: unknown[] | null } | null;
  session?: unknown | null;
}): SignUpOutcome {
  if (data.session) {
    return "signed_in";
  }
  if (
    data.user &&
    Array.isArray(data.user.identities) &&
    data.user.identities.length === 0
  ) {
    return "already_registered_unconfirmed";
  }
  return "needs_email_confirmation";
}

export interface FormattedAuthError {
  message: string;
  isEmailNotConfirmed: boolean;
  isInvalidCredentials: boolean;
  isRateLimited: boolean;
  isAlreadyRegistered: boolean;
}

export interface AuthErrorFormatContext {
  mode?: "signin" | "signup" | "reset";
}

export function formatAuthErrorMessage(
  error: unknown,
  context?: AuthErrorFormatContext,
): FormattedAuthError {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String((error as { message?: unknown }).message || "")
        : String(error || "Authentication failed");

  const lower = raw.toLowerCase();

  if (lower.includes("email not confirmed")) {
    return {
      message:
        "Your email address is not verified yet. Please check your inbox or spam folder and click the verification link, or click 'Resend Verification Email' below.",
      isEmailNotConfirmed: true,
      isInvalidCredentials: false,
      isRateLimited: false,
      isAlreadyRegistered: false,
    };
  }

  if (lower.includes("invalid login credentials")) {
    return {
      message:
        context?.mode === "signup"
          ? "Could not sign in with these credentials. Please check your email and password."
          : "Incorrect email or password. Please verify your login details and try again, or if you are a new user, click 'Sign up' below to create a new account.",
      isEmailNotConfirmed: false,
      isInvalidCredentials: true,
      isRateLimited: false,
      isAlreadyRegistered: false,
    };
  }

  if (
    lower.includes("rate limit") ||
    lower.includes("too many requests") ||
    lower.includes("email rate limit exceeded")
  ) {
    return {
      message:
        "Too many email requests. Please wait a few minutes and try again.",
      isEmailNotConfirmed: false,
      isInvalidCredentials: false,
      isRateLimited: true,
      isAlreadyRegistered: false,
    };
  }

  if (lower.includes("user already registered") || lower.includes("already exists")) {
    return {
      message:
        "An account with this email already exists. Please switch to 'Sign in' below to log in.",
      isEmailNotConfirmed: false,
      isInvalidCredentials: false,
      isRateLimited: false,
      isAlreadyRegistered: true,
    };
  }

  if (
    lower.includes("unable to validate email") ||
    lower.includes("invalid email") ||
    lower.includes("email address is invalid")
  ) {
    return {
      message: "Please enter a valid email address.",
      isEmailNotConfirmed: false,
      isInvalidCredentials: false,
      isRateLimited: false,
      isAlreadyRegistered: false,
    };
  }

  if (lower.includes("password should be at least") || lower.includes("weak_password")) {
    return {
      message: "Password must be at least 6 characters long.",
      isEmailNotConfirmed: false,
      isInvalidCredentials: false,
      isRateLimited: false,
      isAlreadyRegistered: false,
    };
  }

  if (lower.includes("unsupported provider") || lower.includes("provider is not enabled")) {
    return {
      message:
        "Google Sign-In is not enabled yet. Please enable the Google provider in your authentication settings.",
      isEmailNotConfirmed: false,
      isInvalidCredentials: false,
      isRateLimited: false,
      isAlreadyRegistered: false,
    };
  }

  if (
    lower.includes("account reauth failed") ||
    lower.includes("[16]") ||
    lower.includes("[10]") ||
    lower.includes("developer error") ||
    lower.includes("developer_error")
  ) {
    return {
      message:
        "Google Sign-In failed ([16] Account reauth failed): The app SHA-1 fingerprint is not registered in the Android OAuth Client (com.shaverse.bookshelf), or the OAuth Audience is still in 'Testing' mode.",
      isEmailNotConfirmed: false,
      isInvalidCredentials: false,
      isRateLimited: false,
      isAlreadyRegistered: false,
    };
  }

  return {
    message: raw || "Authentication failed. Please try again.",
    isEmailNotConfirmed: false,
    isInvalidCredentials: false,
    isRateLimited: false,
    isAlreadyRegistered: false,
  };
}

export function extractOAuthErrorFromLocation(
  search: string,
  hash: string
): string | null {
  const searchParams = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  const cleanHash = hash.replace(/^#/, "");
  const hashParams = new URLSearchParams(cleanHash);

  const errorDesc =
    searchParams.get("error_description") || hashParams.get("error_description");
  const errorCode = searchParams.get("error") || hashParams.get("error");

  if (!errorDesc && !errorCode) return null;

  const combined = decodeURIComponent(
    (errorDesc || errorCode || "").replace(/\+/g, " ")
  ).trim();

  if (!combined) return null;

  if (/access_denied/i.test(errorCode || "") || /access_denied/i.test(combined)) {
    return "Google Sign-In was cancelled or blocked (Access Denied). If this is a new Google account, please ensure the OAuth consent screen is published or try again.";
  }

  return combined;
}
