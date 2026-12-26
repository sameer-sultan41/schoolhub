"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";

import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { ApiError, Services, type CertificateTemplateRow } from "@/services";
import {
  manualFields,
  toBulkGenerateBody,
} from "@/services/modules/certificate-documents/certificate-documents-helper";
import type { CertificateBulkFormValues } from "@/services/modules/certificate-documents/certificate-documents.schema";

/** Starts a bulk preparation; `useBulkPrepareWatch` follows its job. */
export function useBulkPrepare(
  form: UseFormReturn<CertificateBulkFormValues>,
  template: CertificateTemplateRow | undefined,
  onStarted: (jobId: string, values: CertificateBulkFormValues) => void,
) {
  const t = useTranslations("certificates.documents.bulkPrepare");
  const tCommon = useTranslations("common");
  const idempotencyKey = useIdempotencyKey(form);

  return useFormDialogSubmit({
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
    onSuccess: ({ jobId }, values) => {
      idempotencyKey.clear();
      onStarted(jobId, values);
    },
    fallbackMessage: tCommon("submitFailed"),
  });
}
