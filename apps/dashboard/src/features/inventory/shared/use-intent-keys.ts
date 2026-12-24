"use client";

import { useCallback, useRef } from "react";

import { ApiError } from "@/services";

/**
 * One `Idempotency-Key` per intended action, for a button with no form (`useIdempotencyKey` is a
 * form's). `intent` names everything the request sends: the same intent keeps its key while the
 * outcome is unknown (a lost response), so a retry can't do the work twice, and a changed one gets
 * its own. The key is dropped once the server has answered, either way.
 */
export function useIntentKeys() {
  const keys = useRef(new Map<string, string>());

  return useCallback(async function withKey<T>(
    intent: string,
    send: (key: string) => Promise<T>,
  ): Promise<T> {
    const key = keys.current.get(intent) ?? crypto.randomUUID();
    keys.current.set(intent, key);
    try {
      const answer = await send(key);
      keys.current.delete(intent);
      return answer;
    } catch (error) {
      if (error instanceof ApiError && !error.isTransient) keys.current.delete(intent);
      throw error;
    }
  }, []);
}
