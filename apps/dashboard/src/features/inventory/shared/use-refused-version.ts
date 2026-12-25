"use client";

import { useState } from "react";

import { HTTP_STATUS_CONFLICT } from "@/lib/constants";
import { ApiError } from "@/services";

/**
 * The version (`updated_at`) of a record that the server last refused as out of date (ADR-0051).
 * A dialog sends the version its user saw. After a 409 it shows the record as read since, and only
 * then may it send again. `liveVersion` is the version of the record as last read.
 */
export function useRefusedVersion(liveVersion: string) {
  const [refused, setRefused] = useState<string | null>(null);

  return {
    /** `null` unless the last attempt was refused for its version. */
    refused,
    /** The refused version is still the one read last, so nothing may be sent yet. */
    isReading: refused !== null && refused === liveVersion,
    /** Call it on every failure, with the version that was sent. */
    noteFailure: (error: unknown, sentVersion: string) => {
      const isStale = error instanceof ApiError && error.status === HTTP_STATUS_CONFLICT;
      setRefused(isStale ? sentVersion : null);
    },
  };
}
