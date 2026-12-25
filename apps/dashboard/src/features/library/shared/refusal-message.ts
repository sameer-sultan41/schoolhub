import { conflictMessage } from "@/lib/conflict-message";
import { ApiError } from "@/services";

/** The server's own sentence for a 409 or a 403, for a hook's `describeError`. A fine action's 403
 * says why ("You set this fine's amount…"), which the generic `errors.*` text would replace. */
export function refusalMessage(error: unknown): string | undefined {
  const isForbidden = error instanceof ApiError && error.isPermissionDenied;
  return isForbidden ? error.message : conflictMessage(error);
}
