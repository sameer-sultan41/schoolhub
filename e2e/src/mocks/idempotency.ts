import { fail, type MockResponse } from "./envelope";
import type { MockRequest } from "./router";

/** A module's keyed writes: each runs once per `Idempotency-Key` and repeats its first answer after.
 * As the API does, a write without a key is refused, and a refused write is not remembered. */
export function idempotentWrites() {
  const answers = new Map<string, MockResponse>();

  return function once(request: MockRequest, write: () => MockResponse): MockResponse {
    const key = request.headers["idempotency-key"];
    if (!key) return fail(400, "This request needs a key.", { code: "idempotency_key_required" });
    const first = answers.get(key);
    if (first) return first;
    const answer = write();
    if (answer.status < 300) answers.set(key, answer);
    return answer;
  };
}
