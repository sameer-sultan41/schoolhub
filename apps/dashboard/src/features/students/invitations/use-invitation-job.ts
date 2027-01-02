"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useCurrentUser } from "@/hooks/use-current-user";
import {
  fetchJobWithAge,
  isPollRefused,
  JOB_STALE_AFTER_MS,
  useJobWatch,
} from "@/hooks/use-job-polling";
import { useSessionStorageState } from "@/hooks/use-session-storage-state";
import { queryKeys } from "@/lib/query-client";
import {
  PORTAL_INVITATION_JOB_STORAGE_PREFIX,
  PORTAL_INVITATION_JOBS_MODULE,
} from "@/services/modules/guardian-invitations/guardian-invitations-constant";
import { toInvitationJobResult } from "@/services/modules/guardian-invitations/guardian-invitations-helper";
import { STUDENTS_QUERY_MODULE } from "@/services/modules/students/students-constant";

/** `lost`: unfinished after an hour, or no longer readable, so nobody knows whether it goes on.
 * `unread`: only the last read failed. */
export type InvitationJobStatus = "running" | "succeeded" | "failed" | "lost" | "unread";

/** The tab's one sending job, followed until it is dismissed; it survives a reload. */
export function useInvitationJob() {
  const queryClient = useQueryClient();
  const { data: currentUser } = useCurrentUser();
  // The state works where storage is blocked; the stored copy survives leaving the page.
  const [mountJobId, setMountJobId] = useState<string | null>(null);
  const [storedJobId, setStoredJobId] = useSessionStorageState(
    currentUser ? `${PORTAL_INVITATION_JOB_STORAGE_PREFIX}${currentUser.id}` : null,
  );
  const jobId = mountJobId ?? storedJobId;
  const setJobId = (next: string | null) => {
    setMountJobId(next);
    setStoredJobId(next);
  };

  const watch = useJobWatch(PORTAL_INVITATION_JOBS_MODULE, jobId, fetchJobWithAge, {
    maxDurationMs: JOB_STALE_AFTER_MS,
  });
  const { job } = watch;
  let status: InvitationJobStatus = "running";
  if (job?.status === "succeeded" || job?.status === "failed") status = job.status;
  else if (job?.isStale || watch.isTimedOut || isPollRefused(watch)) status = "lost";
  else if (watch.isError) status = "unread";

  const reload = useEffectEvent(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.module(STUDENTS_QUERY_MODULE) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.module("guardians") });
  });
  // However it ended, it may have invited some of them.
  const hasEnded = jobId !== null && status !== "running" && status !== "unread";
  useEffect(() => {
    if (hasEnded) reload();
  }, [hasEnded, jobId]);

  return {
    job:
      jobId === null
        ? null
        : {
            status,
            progress: job?.progress ?? 0,
            /** Null when the job left no count: how many it invited is then unknown. */
            result: job?.result ? toInvitationJobResult(job.result) : null,
          },
    isBusy: jobId !== null && !hasEnded,
    follow: setJobId,
    dismiss: () => {
      setJobId(null);
    },
    readAgain: watch.resume,
  };
}
export type InvitationJob = NonNullable<ReturnType<typeof useInvitationJob>["job"]>;
