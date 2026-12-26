"use client";

import { useCallback, useRef } from "react";

import { ApiError } from "@/services";

interface Intent {
  key: string;
  /** The request in flight, if any. */
  answer?: Promise<unknown>;
}

/**
 * One `Idempotency-Key` per intended action, for a button with no form (`useIdempotencyKey` is a
 * form's). `intent` names everything the request sends. A repeat while the request is in flight (a
 * double click that lands before the button is disabled) joins it. The key is kept while the
 * outcome is unknown (a lost response), so a retry can't do the work twice, and dropped once the
 * server has answered, either way.
 */
export function useIntentKeys() {
  const intents = useRef(new Map<string, Intent>());

  return useCallback(function withKey<T>(
    intent: string,
    send: (key: string) => Promise<T>,
  ): Promise<T> {
    const known = intents.current.get(intent);
    if (known?.answer) return known.answer as Promise<T>;
    const key = known?.key ?? crypto.randomUUID();

    async function ask(): Promise<T> {
      try {
        const answer = await send(key);
        intents.current.delete(intent);
        return answer;
      } catch (error) {
        if (error instanceof ApiError && !error.isTransient) intents.current.delete(intent);
        else intents.current.set(intent, { key });
        throw error;
      }
    }

    const answer = ask();
    intents.current.set(intent, { key, answer });
    return answer;
  }, []);
}
