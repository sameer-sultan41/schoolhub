"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useJobPolling } from "@/hooks/use-job-polling";
import { queryKeys } from "@/lib/query-client";
import { ApiError, type IssuedCertificate } from "@/services";
import { CERTIFICATE_JOBS_MODULE } from "@/services/modules/certificate-documents/certificate-documents-constant";
import {
  isImageUnavailable,
  isRenderedBy,
  isRenderJobOverdue,
  isRenderOverdue,
} from "@/services/modules/certificate-registry/certificate-registry-helper";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import { useRenderJobs } from "./use-render-jobs";

export type CertificatePdfState = "ready" | "preparing" | "failed";

export interface CertificatePdf {
  state: CertificatePdfState;
  /** True when it wasn't made because an image of its template can't be read. */
  isImageUnavailable: boolean;
  /** True while the job is followed; otherwise only `checkAgain` brings news. */
  isPolling: boolean;
  checkAgain: () => void;
}

/** Whether a certificate's PDF is there. It follows the job when this tab started it; for any
 * other, the certificate's own `has_pdf` and its age are all there is to go by. */
export function useCertificatePdf(certificate: IssuedCertificate): CertificatePdf {
  const queryClient = useQueryClient();
  const { jobs } = useRenderJobs();
  const jobId = certificate.has_pdf
    ? null
    : (jobs[certificate.id] ?? jobs[certificate.document_id] ?? null);
  const { job, isPolling, error, resume } = useJobPolling(CERTIFICATE_JOBS_MODULE, jobId);
  const hasEnded = job?.status === "succeeded" || job?.status === "failed";
  // Only whoever started a job can read it, so a refused poll says nothing about the PDF.
  const isUnknown = jobId === null || (error instanceof ApiError && !error.isTransient);

  useEffect(() => {
    if (!hasEnded) return;
    // Every row of one bulk issue ends at once: they share a single refresh.
    void queryClient.invalidateQueries(
      { queryKey: queryKeys.module(CERTIFICATES_QUERY_MODULE) },
      { cancelRefetch: false },
    );
  }, [hasEnded, jobId, queryClient]);

  function state(): CertificatePdfState {
    if (certificate.has_pdf) return "ready";
    if (job && hasEnded) return isRenderedBy(job, certificate.id) ? "ready" : "failed";
    const isOverdue = job ? isRenderJobOverdue(job) : isUnknown && isRenderOverdue(certificate);
    return isOverdue ? "failed" : "preparing";
  }

  return {
    state: state(),
    isImageUnavailable: job !== undefined && isImageUnavailable(job, certificate.id),
    isPolling,
    checkAgain: () => {
      resume();
      void queryClient.invalidateQueries({
        queryKey: queryKeys.module(CERTIFICATES_QUERY_MODULE),
      });
    },
  };
}
