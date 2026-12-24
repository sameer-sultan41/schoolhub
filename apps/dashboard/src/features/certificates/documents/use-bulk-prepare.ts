"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";

import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useJobPolling } from "@/hooks/use-job-polling";
import { ApiError, Services, type CertificateTemplateRow } from "@/services";
import { CERTIFICATE_JOBS_MODULE } from "@/services/modules/certificate-documents/certificate-documents-constant";
import {
  manualFields,
  toBulkGenerateBody,
} from "@/services/modules/certificate-documents/certificate-documents-helper";
import type { CertificateBulkFormValues } from "@/services/modules/certificate-documents/certificate-documents.schema";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";

/** Starts a bulk preparation and watches its job, as `useGenerateInvoices` does. */
export function useBulkPrepare(
  form: UseFormReturn<CertificateBulkFormValues>,
  template: CertificateTemplateRow | undefined,
) {
  const t = useTranslations("certificates.documents.bulkPrepare");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const idempotencyKey = useIdempotencyKey(form);
  const [jobId, setJobId] = useState<string | null>(null);
  const handledJobRef = useRef<string | null>(null);

  const submit = useFormDialogSubmit({
    form,
    mutationFn: (values: CertificateBulkFormValues) =>
      Services.certificateDocuments.bulkGenerateDocuments(
        toBulkGenerateBody(values),
        idempotencyKey.current(),
      ),
    knownFields: () => [
      "document_template_id",
      "purpose",
      form.getValues("target"),
      ...manualFields(template?.merge_fields).map((field) => field.name),
    ],
    describeError: (error) =>
      error instanceof ApiError && error.isNotFound ? t("nobody") : undefined,
    onSuccess: (accepted) => {
      idempotencyKey.clear();
      setJobId(accepted.jobId);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  const { job, isTimedOut, isError, error, resume } = useJobPolling(CERTIFICATE_JOBS_MODULE, jobId);
  const hasEnded = job?.status === "succeeded" || job?.status === "failed";
  const isPollRefused = isError && !(error instanceof ApiError && error.isTransient);

  useEffect(() => {
    if (!job || !hasEnded || handledJobRef.current === job.id) return;
    handledJobRef.current = job.id;
    invalidate();
  }, [job, hasEnded, invalidate]);

  return {
    handleSubmit: submit.handleSubmit,
    formError: submit.formError,
    isPending: submit.isPending,
    isStarted: jobId !== null,
    /** The job once it has ended. */
    endedJob: hasEnded ? job : undefined,
    progress: job?.progress ?? 0,
    isPollRefused,
    /** The watch stopped while the job may still be running. */
    isStalled: !hasEnded && !isPollRefused && (isTimedOut || isError),
    resume,
  };
}
