import type { LoginCredentials, MfaChallengeResponse, RefreshResponse } from "@schoolhub/types";
import { buildLoginResponse, buildUser, toApiUser, type MockUser } from "@/data/factories";
import { fail, noContent, ok } from "../envelope";
import type { MockModule } from "../router";
import { fieldError } from "./attendance-mock-utils";

export interface AuthModuleOptions {
  /** The signed-in user `/auth/me` and `/auth/login` resolve to. */
  user?: MockUser;
  /** Credentials that succeed. Anything else gets the API's real 401 envelope. */
  credentials?: LoginCredentials;
  /** Start signed out: `/auth/me` and `/auth/refresh` 401 until a successful login. */
  signedOut?: boolean;
  /** The account has TOTP on: login answers a challenge, and `/auth/mfa:verify` takes this
   * code (`core/rbac/views.py`'s `LoginView`/`MfaVerifyView`). */
  mfaCode?: string;
}

const MFA_TOKEN = "e2e-mfa-challenge";

/** What the authenticator app shows for a factor turned on in the browser (`:enroll`). */
export const MFA_APP_CODE = "246810";

/** The recovery codes `:confirm` answers, in the API's format. */
export const MFA_RECOVERY_CODES = ["AAAA-BBBB-CCCC-DDDD", "BBBB-CCCC-DDDD-AAAA"] as const;

/** The login every stubbed session has unless a spec names its own. */
export const DEFAULT_CREDENTIALS: LoginCredentials = {
  identifier: "admin@cityschool.test",
  password: "correct-horse-battery-staple",
};

/**
 * `/auth/*` — login, session restore, refresh rotation, logout.
 *
 * Models the real state machine rather than returning a fixed 200: the access token is
 * short-lived and in memory only, so a cold load calls `/auth/refresh` before `/auth/me`
 * (see `apps/dashboard/src/lib/auth.ts`). Tests that assert on session restore depend on
 * that ordering being reproduced faithfully.
 */
export function authModule(options: AuthModuleOptions = {}): MockModule {
  const user = options.user ?? buildUser();
  const credentials = options.credentials ?? DEFAULT_CREDENTIALS;

  return (api) => {
    let signedIn = !options.signedOut;
    let account = user;
    /** The code sign-in asks for; undefined while the second factor is off. */
    let mfaCode = options.mfaCode;
    let unusedRecoveryCodes: string[] = [];
    let refreshCount = 0;

    api.post("/auth/login", (request) => {
      const body = request.json() as LoginCredentials | null;
      if (body?.identifier !== credentials.identifier || body.password !== credentials.password) {
        // The real API returns a deliberately vague 401 so it cannot be used to
        // enumerate which identifiers exist.
        return fail(401, "Incorrect email/phone or password.");
      }
      if (mfaCode !== undefined) {
        // A challenge, not a session: no token, no cookie, no user.
        return ok<MfaChallengeResponse>({ mfa_required: true, mfa_token: MFA_TOKEN });
      }
      signedIn = true;
      return ok(buildLoginResponse({ user: toApiUser(account) }));
    });

    // `POST /auth/mfa:<action>`. The router turns `:action` into `([^/]+)`, which captures the
    // colon too, so the parameter reads `:verify`.
    api.post("/auth/mfa:action", (request) => {
      const action = request.params["action"]?.replace(/^:/, "");
      const body = request.json() as {
        mfa_token?: string;
        code?: string;
        recovery_code?: string;
        current_password?: string;
      } | null;
      const wrongPassword = () =>
        body?.current_password === credentials.password
          ? undefined
          : fieldError("current_password", "Current password is incorrect.");
      // 400, not 401: a wrong code must never look like a dead session.
      const wrongCode = () => fail(400, "That code is not valid.", { code: "invalid_mfa_code" });

      if (action === "enroll") {
        const secret = "test-secret-key";
        return (
          wrongPassword() ?? ok({ secret, otpauth_uri: `otpauth://totp/E2E:user?secret=${secret}` })
        );
      }
      if (action === "confirm") {
        if (body?.code !== MFA_APP_CODE) return wrongCode();
        mfaCode = MFA_APP_CODE;
        unusedRecoveryCodes = [...MFA_RECOVERY_CODES];
        account = { ...account, mfa_enabled: true };
        return ok({
          ...buildLoginResponse({ user: toApiUser(account) }),
          recovery_codes: [...MFA_RECOVERY_CODES],
        });
      }
      if (action === "disable") {
        const refused = wrongPassword();
        if (refused) return refused;
        const isRecoveryCode = unusedRecoveryCodes.includes(body?.recovery_code ?? "");
        if (body?.code !== mfaCode && !isRecoveryCode) return wrongCode();
        mfaCode = undefined;
        account = { ...account, mfa_enabled: false };
        return noContent();
      }
      if (action !== "verify") return fail(404, "Not found.");
      if (body?.mfa_token !== MFA_TOKEN) {
        return fail(400, "This sign-in has expired. Sign in again.", {
          code: "mfa_challenge_invalid",
        });
      }
      if (body.code !== mfaCode) return wrongCode();
      signedIn = true;
      return ok(buildLoginResponse({ user: toApiUser(account) }));
    });

    api.post("/auth/refresh", () => {
      if (!signedIn) return fail(401, "Refresh token is missing or expired.");
      refreshCount += 1;
      // Rotating token: a new value every time, so a replayed old one is detectable.
      return ok<RefreshResponse>({
        access_token: `e2e-access-token-${refreshCount}`,
        expires_in: 900,
      });
    });

    api.get("/auth/me", () => {
      if (!signedIn) return fail(401, "Authentication credentials were not provided.");
      return ok(toApiUser(account));
    });

    api.post("/auth/logout", () => {
      signedIn = false;
      return noContent();
    });
  };
}
