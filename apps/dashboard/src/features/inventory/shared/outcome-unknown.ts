import { ApiError } from "@/services";

/** Whether the server may have done the write although no answer says so. */
export function isOutcomeUnknown(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 0 || error.isServerError;
}
