"use client";

import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";

import { ImpersonationForbiddenNotice } from "@/components/impersonation-forbidden-notice";
import { useIsImpersonating } from "@/hooks/use-is-impersonating";
import { homePathFor } from "@/lib/home-path";
import { MfaEnrollSteps } from "./mfa-enroll-steps";

/**
 * `/mfa/enroll`: a platform operator's first sign-in turns TOTP on. Reached with a password-only
 * session (the console sends an operator without TOTP here); the confirm answers a session with
 * the second factor, so the console opens without signing in again.
 */
export function MfaEnrollForm() {
  // Refused 403 `impersonation_forbidden` under impersonation (ADR-0037): say so, offer nothing.
  return useIsImpersonating() ? <ImpersonationForbiddenNotice /> : <OperatorEnrolment />;
}

function OperatorEnrolment() {
  const router = useRouter();
  const queryClient = useQueryClient();
  return (
    <MfaEnrollSteps
      headingAs="h1"
      onEnabled={() => {
        // `/auth/me` changed (mfa_enabled) and the session is new: nothing cached stays.
        queryClient.clear();
      }}
      onFinished={(session) => {
        router.refresh();
        router.replace(homePathFor(session.user));
      }}
    />
  );
}
