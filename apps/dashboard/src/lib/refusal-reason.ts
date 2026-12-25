import { ApiError } from "@schoolhub/api-client";

/** Where a refusal names its reason, for a screen that reacts to one of them. */
const REASON_META_KEY = "reason";

/** A refusal's `meta.reason`, or `null` when it carries none (or isn't an `ApiError`). */
export function refusalReason(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const reason = error.meta[REASON_META_KEY];
  return typeof reason === "string" ? reason : null;
}
