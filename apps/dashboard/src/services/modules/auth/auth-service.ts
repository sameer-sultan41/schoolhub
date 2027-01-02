import { ApiError } from "@schoolhub/api-client";
import { isMfaChallenge } from "@schoolhub/types";
import {
  accessTokenStore,
  apiClient,
  authProxyClient,
  clearSessionCookie,
  endImpersonatedSession,
  forgetImpersonatedTab,
  isImpersonating,
  mfaChallengeStore,
  sessionProxyClient,
  setSessionCookie,
  startImpersonatedSession,
} from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type {
  AuthenticatedUser,
  ChangePasswordInput,
  ImpersonationExchange,
  InvitationAccept,
  InvitationLink,
  InvitationPreview,
  LoginCredentials,
  LoginResponse,
  LoginResult,
  MfaConfirmResponse,
  MfaDisableInput,
  MfaEnrollInput,
  MfaEnrollResponse,
  MfaFactor,
  PasswordResetConfirm,
  PasswordResetRequest,
} from "./auth-type";

/**
 * The auth domain's API calls. Every dashboard consumer reaches these through
 * `Services.auth.*` (see `@/services`) — never by importing this file directly and never
 * by importing `@schoolhub/api-client` directly.
 */

export type {
  AuthenticatedUser,
  ChangePasswordInput,
  InvitationAccept,
  InvitationLink,
  InvitationPreview,
  LoginCredentials,
  LoginResponse,
  LoginResult,
  MfaConfirmResponse,
  MfaEnrollResponse,
  MfaFactor,
  PasswordResetConfirm,
  PasswordResetRequest,
} from "./auth-type";

/** A completed sign-in's token and the proxy's session marker. */
function startSession(data: { access_token: string; expires_in: number }): void {
  forgetImpersonatedTab();
  accessTokenStore.set(data.access_token, data.expires_in);
  setSessionCookie();
}

/**
 * Password sign-in. An account with TOTP on gets a challenge instead of a session: no token, no
 * cookie, only the `mfa_token` kept for `verifyMfa`.
 */
export async function login(credentials: LoginCredentials): Promise<LoginResult> {
  const { data } = await authProxyClient.post<LoginResult>(endpoints.auth.login, credentials, {
    // Lets the API set the HttpOnly refresh cookie on this same-origin response.
    credentials: "include",
    skipAuthRefresh: true,
  });
  if (isMfaChallenge(data)) {
    mfaChallengeStore.set(data.mfa_token);
    return data;
  }
  mfaChallengeStore.set(null);
  startSession(data);
  return data;
}

/** Whether a password sign-in is waiting for its second factor in this tab. */
export function hasPendingMfaChallenge(): boolean {
  return mfaChallengeStore.get() !== null;
}

/** Notifies `listener` whenever the pending challenge is set or spent (`useSyncExternalStore`). */
export function subscribeMfaChallenge(listener: () => void): () => void {
  return mfaChallengeStore.subscribe(listener);
}

/**
 * Completes a challenged sign-in with a TOTP or recovery code. Every refusal is a 400 or 429 and
 * never a 401, so no refresh is tried and no sign-out happens: a wrong code keeps the challenge
 * for another try; a dead one (`mfa_challenge_invalid`) is dropped, and the user signs in again.
 */
export async function verifyMfa(factor: MfaFactor): Promise<LoginResponse> {
  const mfaToken = mfaChallengeStore.get();
  try {
    const { data } = await authProxyClient.post<LoginResponse>(
      endpoints.auth.mfaVerify,
      { mfa_token: mfaToken ?? "", ...factor },
      { credentials: "include", skipAuthRefresh: true },
    );
    mfaChallengeStore.set(null);
    startSession(data);
    return data;
  } catch (error) {
    if (error instanceof ApiError && error.code === "mfa_challenge_invalid") {
      mfaChallengeStore.set(null);
    }
    throw error;
  }
}

/** A new, not-yet-enabled TOTP secret for the signed-in user, who gives their password again. */
export async function enrollMfa(values: MfaEnrollInput): Promise<MfaEnrollResponse> {
  const { data } = await apiClient.post<MfaEnrollResponse>(endpoints.auth.mfaEnroll, values);
  return data;
}

/** Turns the signed-in user's own second factor off (204), given their password and one factor. A
 * wrong password is a 400 naming the field, a wrong code a 400 `invalid_mfa_code`. */
export async function disableMfa(input: MfaDisableInput): Promise<void> {
  await apiClient.post(endpoints.auth.mfaDisable, input);
}

/** A session that can't continue: drop the token and the proxy's marker, so a link to /login
 * reaches it instead of being sent back into the shell. */
function endSession(): void {
  accessTokenStore.clear();
  clearSessionCookie();
}

/**
 * Turns TOTP on with a first code. The answer is a fresh session carrying the second factor and
 * the ten recovery codes, shown once; through the auth proxy, since it sets the refresh cookie.
 *
 * The auth proxy never refreshes, and the QR step can outlast the 15-minute access token, so an
 * expired token is refreshed first through `apiClient`'s single-flight refresh. A session that
 * can't be refreshed, or a 401 here, ends the session.
 */
export async function confirmMfa(code: string): Promise<MfaConfirmResponse> {
  if (!accessTokenStore.isValid()) {
    const token = await apiClient.refresh();
    if (!token) {
      endSession();
      throw new ApiError({
        code: "unauthenticated",
        message: "Your session has ended. Sign in again.",
        status: 401,
        url: endpoints.auth.mfaConfirm,
      });
    }
  }
  try {
    const { data } = await authProxyClient.post<MfaConfirmResponse>(
      endpoints.auth.mfaConfirm,
      { code },
      { credentials: "include" },
    );
    startSession(data);
    return data;
  } catch (error) {
    if (error instanceof ApiError && error.isUnauthenticated) endSession();
    throw error;
  }
}

export async function logout(): Promise<void> {
  // An impersonated session releases its grant and never touches this browser's refresh cookie,
  // which is not its own (ADR-0037).
  if (isImpersonating()) {
    await endImpersonation();
    return;
  }
  try {
    await authProxyClient.post(endpoints.auth.logout, undefined, {
      credentials: "include",
      skipAuthRefresh: true,
    });
  } catch (error) {
    // A failed logout must never trap the user in the app; the cookie expires regardless.
    if (!(error instanceof ApiError)) throw error;
  } finally {
    accessTokenStore.clear();
    clearSessionCookie();
  }
}

/** Changes the signed-in user's own password (204) and ends their other sessions. The refresh
 * cookie names this one, which the API renews, so the call goes through the auth proxy. A wrong
 * current password or a weak new one is a 400 with the field named. */
export async function changePassword(input: ChangePasswordInput): Promise<void> {
  await sessionProxyClient.post(endpoints.auth.changePassword, input, { credentials: "include" });
}

/** Current user + effective permissions. The single source for permission-aware UI. */
export async function fetchCurrentUser(): Promise<AuthenticatedUser> {
  const { data } = await apiClient.get<AuthenticatedUser>(endpoints.auth.me, {
    credentials: "include",
  });
  return data;
}

/**
 * Restore a session on a cold page load: there is no access token in memory yet, but the
 * refresh cookie may still be valid.
 *
 * Returns `null` only when the user must genuinely sign in again. A **transient** failure
 * — the auth throttle, a 5xx, an offline moment — is rethrown instead, because returning
 * `null` here reads as "signed out" all the way up to the app shell. `useSession` retries
 * it under the shared policy rather than dropping a still-valid session at `/login`; a
 * cold load during a blip is exactly when this used to bite.
 */
export async function restoreSession(): Promise<AuthenticatedUser | null> {
  if (!accessTokenStore.isValid()) {
    // Through the client's single-flight refresh, not a direct call: a cold load
    // and an authenticated request's 401 can happen together, and two
    // simultaneous refreshes against a 10/min throttle is how a throttle window
    // becomes a sign-out.
    const token = await apiClient.refresh();
    if (!token) return null;
  }

  try {
    const user = await fetchCurrentUser();
    // Keeps the proxy's marker in sync with reality: it may be missing here even
    // though the refresh cookie was still valid (e.g. non-HttpOnly cookies got
    // cleared independently, or this is the first visit since this code shipped).
    setSessionCookie();
    return user;
  } catch (error) {
    if (error instanceof ApiError && error.isTransient) throw error;
    accessTokenStore.clear();
    clearSessionCookie();
    return null;
  }
}

/**
 * The emailed-link endpoints (ADR-0033). All four are unauthenticated and set no cookie, so
 * they call the API directly rather than through the `/api/auth` proxy, and never try a
 * refresh: a 401 here would not mean an expired session. Every unusable link is a 400
 * `invalid_link`.
 */
const LINK_REQUEST = { skipAuthRefresh: true } as const;

/** Who an invitation is for and which school sent it, before a password is set. */
export async function previewInvitation(link: InvitationLink): Promise<InvitationPreview> {
  const { data } = await apiClient.post<InvitationPreview>(
    endpoints.auth.invitationPreview,
    link,
    LINK_REQUEST,
  );
  return data;
}

/** Sets the password and activates the account; `204`. */
export async function acceptInvitation(body: InvitationAccept): Promise<void> {
  await apiClient.post(endpoints.auth.invitationAccept, body, LINK_REQUEST);
}

/** `204` whether or not the email has an account here, so it reveals nothing. */
export async function requestPasswordReset(body: PasswordResetRequest): Promise<void> {
  await apiClient.post(endpoints.auth.passwordReset, body, LINK_REQUEST);
}

/** Sets the new password from a reset link and signs out every device; `204`. */
export async function confirmPasswordReset(body: PasswordResetConfirm): Promise<void> {
  await apiClient.post(endpoints.auth.passwordResetConfirm, body, LINK_REQUEST);
}

/**
 * The impersonation handoff (ADR-0037): spends the console's single-use code for an access token of
 * the user, with no refresh token, and makes it this tab's session. The tab's in-memory token is
 * dropped first, so the exchange is anonymous and a refused code leaves no token behind; the host's
 * own cookie session is not touched. Straight to the API, never a refresh: a 400 `invalid_link` is
 * an unusable code.
 */
export async function exchangeImpersonationCode(code: string): Promise<void> {
  accessTokenStore.clear();
  const { data } = await apiClient.post<ImpersonationExchange>(
    endpoints.auth.impersonationExchange,
    { code },
    LINK_REQUEST,
  );
  startImpersonatedSession(data.access, data.expires_in);
}

/**
 * Ends this tab's impersonated session: releases its grant (`:end`), then forgets it here. A grant
 * that already ended answers 401 or 404, which ends the same way; only a non-API failure rethrows.
 */
export async function endImpersonation(): Promise<void> {
  try {
    await apiClient.post(endpoints.auth.impersonationEnd, undefined, { skipAuthRefresh: true });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
  } finally {
    endImpersonatedSession();
  }
}

/** Forgets this tab's impersonated session without a request: the API already said it ended. */
export function forgetImpersonation(): void {
  endImpersonatedSession();
}
