import { ApiError } from "@/services";

/** The codes whose own sentence says more than their generic translation: a 403 on a record shared
 * by every campus, and a 409 naming the duplicate. */
const SPOKEN_CODES: readonly string[] = ["permission_denied", "conflict"];

/** The server's own reason for such a refusal, for a form's or confirm's `describeError`;
 * `undefined` for any other error, which keeps its usual message. */
export function transportRefusal(error: unknown): string | undefined {
  return error instanceof ApiError && SPOKEN_CODES.includes(error.code) ? error.message : undefined;
}
