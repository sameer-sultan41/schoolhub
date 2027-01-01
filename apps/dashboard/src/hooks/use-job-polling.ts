"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import type { JobStatus } from "@schoolhub/types";

const POLL_INTERVAL_MS = 2000;
/** ~2 minutes — long enough for a real CSV export/import, short enough that a stuck
 * worker doesn't leave the UI spinning forever. */
const MAX_POLL_DURATION_MS = 120_000;
/** An unfinished job older than this has lost its worker: the longest one takes minutes. */
export const JOB_STALE_AFTER_MS = 60 * 60 * 1000;

export type JobWithAge = BackgroundJobRecord & { isStale: boolean };

/** Judged by the job's own times when it is read: a killed worker leaves it `running` for good. */
export async function fetchJobWithAge(id: string): Promise<JobWithAge> {
  const job = await Services.jobs.fetchJob(id);
  const since = new Date(job.started_at ?? job.created_at).getTime();
  return { ...job, isStale: Date.now() - since > JOB_STALE_AFTER_MS };
}

/** Whether the server refused the poll (403, 404) rather than failing to answer it. */
export function isPollRefused({
  isError,
  error,
}: Pick<JobWatchResult<unknown>, "isError" | "error">): boolean {
  return isError && !(error instanceof ApiError && error.isTransient);
}

export interface JobWatchResult<TJob> {
  job: TJob | undefined;
  /** True while an actual poll is scheduled — false once terminal, timed out,
   * errored, or `jobId` is null. */
  isPolling: boolean;
  isTimedOut: boolean;
  /** True once the poll request itself has failed — distinct from the job itself
   * reaching `status: "failed"`, which is a normal terminal state the request
   * succeeded in reporting. */
  isError: boolean;
  /** The failed poll's error while `isError` is true, else `null`. */
  error: unknown;
  /** Starts a fresh watch of the same job — an immediate poll and a new timeout
   * budget. For a caller whose watch timed out or hit a poll error while the job
   * itself may well still be running: resuming observes that job, where re-triggering
   * would orphan it. A no-op while `jobId` is null. */
  resume: () => void;
}

export type JobPollingResult = JobWatchResult<BackgroundJobRecord>;

export interface JobPollingCallbacks {
  /** How long a watch may last. Defaults to `MAX_POLL_DURATION_MS`; a long import needs more. */
  maxDurationMs?: number | undefined;
  /** Called once each time a watch times out — e.g. a "still running" toast. */
  onTimedOut?: () => void;
  /** Called once each time a poll request fails for good (after the app's retries). */
  onError?: () => void;
}

/**
 * Polls `GET /jobs/{id}` (via `Services.jobs.fetchJob`) at `POLL_INTERVAL_MS` until the
 * job reaches `succeeded`/`failed`, the poll request itself errors, or
 * `maxDurationMs` (default `MAX_POLL_DURATION_MS`) elapses first. `module` namespaces the query key (e.g.
 * `"staff"`) so two features polling different jobs never collide on one cache entry.
 *
 * Every watch — a new `jobId`, the same `jobId` again after being `null` (a dialog
 * reopened), or `resume()` — gets its own number, and with it its own query-cache entry
 * and timeout budget, so it never inherits a previous watch's cached timeout or poll
 * error.
 *
 * The timeout is a `setTimeout` whose callback calls `setTimedOutWatch` — not a
 * `Date.now()` comparison read during render. An unchanging "still running" poll
 * response leaves `data` referentially the same, so nothing would re-render on its own
 * once polling stopped producing new data; the state update is what reaches the UI.
 */
export function useJobPolling(
  module: string,
  jobId: string | null,
  callbacks: JobPollingCallbacks = {},
): JobPollingResult {
  return useJobWatch(module, jobId, Services.jobs.fetchJob, callbacks);
}

/**
 * `useJobPolling` over any job endpoint: `fetchJob` reads one job by id (a school's platform
 * job, `GET /platform/tenants/{id}/jobs/{job_id}`, say). Same watch, timeout and resume.
 */
export function useJobWatch<TJob extends { status: JobStatus }>(
  module: string,
  jobId: string | null,
  fetchJob: (jobId: string) => Promise<TJob>,
  callbacks: JobPollingCallbacks = {},
): JobWatchResult<TJob> {
  const { maxDurationMs = MAX_POLL_DURATION_MS } = callbacks;
  const [watch, setWatch] = useState(0);
  // React's "store the previous value in state" pattern — resets per `jobId` change
  // during render, not in an effect, so no render ever sees the old watch's state.
  const [watchedJobId, setWatchedJobId] = useState(jobId);
  if (jobId !== watchedJobId) {
    setWatchedJobId(jobId);
    setWatch((current) => current + 1);
  }
  const [timedOutWatch, setTimedOutWatch] = useState<number | null>(null);

  // The RAW timer firing — used only to stop the query (`skipToken` below). Reported
  // `isTimedOut` is narrower (see below).
  const rawTimedOut = jobId !== null && timedOutWatch === watch;

  const query = useQuery({
    queryKey: queryKeys.jobWatch(module, jobId ?? "none", watch),
    queryFn: jobId !== null && !rawTimedOut ? () => fetchJob(jobId) : skipToken,
    // Polling a background job the user is actively waiting on is exactly the case
    // this option exists for — without it, TanStack Query pauses polling the moment
    // the tab loses focus, and a user who switches tabs mid-export would come back to
    // a false timeout instead of their finished file.
    refetchIntervalInBackground: true,
    refetchInterval: (latest) => {
      const status = latest.state.data?.status;
      if (status === "succeeded" || status === "failed") return false;
      if (latest.state.status === "error") return false;
      return POLL_INTERVAL_MS;
    },
  });

  const job = query.data;
  const isTerminal = job?.status === "succeeded" || job?.status === "failed";
  // Nothing left for the timeout to guard once the job finished or the poll failed.
  const isSettled = isTerminal || query.isError;

  useEffect(() => {
    if (jobId === null || isSettled) return undefined;
    const timer = setTimeout(() => {
      setTimedOutWatch(watch);
    }, maxDurationMs);
    return () => {
      clearTimeout(timer);
    };
  }, [jobId, watch, isSettled, maxDurationMs]);

  const resume = useCallback(() => {
    setWatch((current) => current + 1);
  }, []);

  // Gated anyway: the timer and a final terminal poll can land in the same tick, and a
  // job that finished must never read as "still running".
  const isTimedOut = rawTimedOut && !isSettled;

  // Effect Events, so a caller's inline callbacks (fresh every render) fire once per
  // transition to true, not on every render while it stays true.
  const notifyTimedOut = useEffectEvent(() => {
    callbacks.onTimedOut?.();
  });
  const notifyError = useEffectEvent(() => {
    callbacks.onError?.();
  });
  useEffect(() => {
    if (isTimedOut) notifyTimedOut();
  }, [isTimedOut]);
  useEffect(() => {
    if (query.isError) notifyError();
  }, [query.isError]);

  return {
    job,
    isPolling: jobId !== null && !isSettled && !isTimedOut,
    isTimedOut,
    isError: query.isError,
    error: query.isError ? query.error : null,
    resume,
  };
}
