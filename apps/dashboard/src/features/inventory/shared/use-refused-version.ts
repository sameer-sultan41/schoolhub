"use client";

import { useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";

import { HTTP_STATUS_CONFLICT } from "@/lib/constants";
import { ApiError } from "@/services";

/**
 * The version (`updated_at`) of a record that the server last refused as out of date (ADR-0051).
 * A dialog sends the version its user saw. After a 409 it shows the record as read since, and only
 * then may it send again.
 */
export function useRefusedVersion() {
  const [refused, setRefused] = useState<string | null>(null);

  return {
    /** `null` unless the last attempt was refused for its version. */
    refused,
    /** Call it on every failure, with the version that was sent. */
    noteFailure: (error: unknown, sentVersion: string) => {
      const isStale = error instanceof ApiError && error.status === HTTP_STATUS_CONFLICT;
      setRefused(isStale ? sentVersion : null);
    },
  };
}

/** Whether the refused version still shows because the read after the refusal is not in; one that
 * waits for the connection is not in either. A read that brings the same version ends the wait: a 409
 * can have another cause. */
export function isAwaitingRead(
  refused: string | null,
  liveVersion: string,
  query: Pick<UseQueryResult, "fetchStatus" | "isError">,
): boolean {
  // Read on every render: TanStack Query re-renders only for the fields a render has read.
  const { fetchStatus, isError } = query;
  return refused === liveVersion && (fetchStatus !== "idle" || isError);
}
