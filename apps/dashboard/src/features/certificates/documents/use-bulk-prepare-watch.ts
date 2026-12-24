"use client";

import { useEffect, useEffectEvent } from "react";

import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useJobPolling } from "@/hooks/use-job-polling";
import { ApiError } from "@/services";
import { CERTIFICATE_JOBS_MODULE } from "@/services/modules/certificate-documents/certificate-documents-constant";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";

/** Follows one bulk preparation's job, and reloads the documents when it ends. */
export function useBulkPrepareWatch(jobId: string) {
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const { job, isTimedOut, isError, error, resume } = useJobPolling(CERTIFICATE_JOBS_MODULE, jobId);
  const hasEnded = job?.status === "succeeded" || job?.status === "failed";
  const isPollRefused = isError && !(error instanceof ApiError && error.isTransient);

  const reloadDocuments = useEffectEvent(() => {
    invalidate();
  });
  useEffect(() => {
    if (hasEnded) reloadDocuments();
  }, [hasEnded]);

  return {
    /** The job once it has ended. */
    endedJob: hasEnded ? job : undefined,
    progress: job?.progress ?? 0,
    isPollRefused,
    /** The watch stopped while the job may still be running. */
    isStalled: !hasEnded && !isPollRefused && (isTimedOut || isError),
    resume,
  };
}
export type BulkPrepareWatch = ReturnType<typeof useBulkPrepareWatch>;
