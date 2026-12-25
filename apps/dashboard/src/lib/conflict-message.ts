import { ApiError } from "@schoolhub/api-client";
import { HTTP_STATUS_CONFLICT } from "@/lib/constants";

/** A 409's own sentence ("Titles still use this category…"), for a hook's `describeError`: it
 * names no field, so the generic `errors.conflict` text would replace it. */
export function conflictMessage(error: unknown): string | undefined {
  return error instanceof ApiError && error.status === HTTP_STATUS_CONFLICT
    ? error.message
    : undefined;
}
