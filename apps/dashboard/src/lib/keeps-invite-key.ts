import { ApiError } from "@schoolhub/api-client";

/**
 * Whether a failed invitation is retried under the same `Idempotency-Key`: only when the API
 * never answered or was rate limited. A server error may have saved the invitation without
 * queueing its email, and the same key would then replay "sent".
 */
export function keepsInviteKey(error: unknown): boolean {
  return error instanceof ApiError && error.isTransient && !error.isServerError;
}
