"use client";

import { useCallback, useMemo } from "react";

import { useSessionStorageState } from "@/hooks/use-session-storage-state";
import { CERTIFICATE_RENDER_JOBS_KEY } from "@/services/modules/certificate-registry/certificate-registry-constant";
import { parseRenderJobs } from "@/services/modules/certificate-registry/certificate-registry-helper";

/**
 * The PDF jobs this tab started, by certificate id, or by document id for a bulk issue (its answer
 * names no certificate). Kept for the tab, since a certificate doesn't name its job.
 */
export function useRenderJobs() {
  const [stored, setStored] = useSessionStorageState(CERTIFICATE_RENDER_JOBS_KEY);
  const jobs = useMemo(() => parseRenderJobs(stored), [stored]);
  const track = useCallback(
    (ids: readonly string[], jobId: string) => {
      const added = Object.fromEntries(ids.map((id) => [id, jobId]));
      setStored(JSON.stringify({ ...jobs, ...added }));
    },
    [jobs, setStored],
  );
  return { jobs, track };
}
