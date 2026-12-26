import { HTTP_STATUS_CONFLICT } from "@/lib/constants";
import { ApiError } from "@/services";

/** Whether the server may have done the write although no answer says so. */
export function isOutcomeUnknown(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 0 || error.isServerError;
}

/** Whether the answer says that this attempt was not stored, nor an earlier send of it: the server
 * looks for its key before it checks the version or anything else. */
export function isAttemptRefused(error: unknown): boolean {
  return error instanceof ApiError && (error.isValidation || error.status === HTTP_STATUS_CONFLICT);
}
