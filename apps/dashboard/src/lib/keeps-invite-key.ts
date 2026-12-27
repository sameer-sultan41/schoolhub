import { ApiError } from "@schoolhub/api-client";

/**
 * Whether a failed invitation is retried under the same `Idempotency-Key`: only when no answer
 * came or it was rate limited. After a server error the invitation may be saved without its email
 * being queued, and the same key would then replay "sent". The cost is a second email when a
 * gateway timed out on a request that had worked; its link replaces the first.
 */
export function keepsInviteKey(error: unknown): boolean {
  return error instanceof ApiError && error.isTransient && !error.isServerError;
}
