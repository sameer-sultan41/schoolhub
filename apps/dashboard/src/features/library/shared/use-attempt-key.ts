"use client";

import { useCallback, useRef } from "react";

import { ApiError } from "@/services";

/**
 * Sends a request under its own `Idempotency-Key`. The key is reused only when the last request
 * was never answered (offline, a gateway timeout) and this one repeats the same `attempt`: it may
 * have gone through, so the server must replay it rather than do it twice. A refusal is an answer,
 * so trying again after one is a new request.
 */
export function useAttemptKey() {
  const unansweredRef = useRef<{ attempt: string; key: string } | null>(null);

  return useCallback(async function send<T>(
    attempt: string,
    request: (idempotencyKey: string) => Promise<T>,
  ): Promise<T> {
    const last = unansweredRef.current;
    const key = last?.attempt === attempt ? last.key : crypto.randomUUID();
    unansweredRef.current = null;
    try {
      return await request(key);
    } catch (error) {
      if (error instanceof ApiError && error.isTransient) unansweredRef.current = { attempt, key };
      throw error;
    }
  }, []);
}
