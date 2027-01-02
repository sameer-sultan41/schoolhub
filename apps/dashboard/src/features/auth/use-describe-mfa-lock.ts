"use client";

import { useTranslations } from "next-intl";

import { ApiError } from "@/services";

/** Minutes to wait, rounded up, from a refusal's `Retry-After` seconds. */
function minutesFrom(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 60));
}

/** Describes a lock on the second factor: how long it lasts, or who lifts it. `undefined` for any
 * other error. */
export function useDescribeMfaLock(): (error: unknown) => string | undefined {
  const t = useTranslations("auth.mfa.verify");
  return (error) => {
    if (!(error instanceof ApiError) || error.code !== "mfa_locked") return undefined;
    return error.retryAfter !== null
      ? t("lockedFor", { minutes: minutesFrom(error.retryAfter) })
      : t("locked");
  };
}
