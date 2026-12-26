"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { Skeleton } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { IssuedDialog } from "@/features/certificates/registry/issued-dialog";
import { useRenderJobs } from "@/features/certificates/registry/use-render-jobs";
import { useDocumentName } from "@/features/certificates/shared/use-document-name";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useSchoolTimeZone } from "@/hooks/use-school-time-zone";
import { hasPermission } from "@/lib/permissions";
import { Services, type CertificateDocumentRow, type IssuedCertificate } from "@/services";
import { toIssueBody } from "@/services/modules/certificate-registry/certificate-registry-helper";
import {
  createCertificateIssueSchema,
  type CertificateIssueFormValues,
} from "@/services/modules/certificate-registry/certificate-registry.schema";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import { TEMPLATE_VIEW } from "./document-actions";
import { useDocumentTemplate } from "./use-document-queries";

type ExpiryField = "loading" | "offered" | "none";

/** Whether to offer an expiry date: a certificate given once per session has none. A viewer who
 * can't read the template is offered it, and the server refuses it on the field. */
function useExpiryField(document: CertificateDocumentRow, isTimeZoneLoading: boolean): ExpiryField {
  const { data: currentUser } = useCurrentUser();
  const template = useDocumentTemplate(
    hasPermission(currentUser, TEMPLATE_VIEW) ? document.document_template_id : undefined,
  );
  if (document.category === "transfer_certificate") return "none";
  if (template.data?.one_per_session === true) return "none";
  // A failed read is read again after a refusal, which must not take the field away.
  const isTemplateLoading = template.isLoading && !template.isFetched;
  return isTemplateLoading || isTimeZoneLoading ? "loading" : "offered";
}

/** Issues an approved document, then shows the certificate. Mounted only while open. */
export function IssueDialog({
  document,
  onClose,
}: {
  document: CertificateDocumentRow;
  onClose: () => void;
}) {
  const t = useTranslations("certificates.documents.issue");
  const tCommon = useTranslations("common");
  const documentName = useDocumentName();
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const { track } = useRenderJobs();
  const { timeZone, isLoading: isTimeZoneLoading } = useSchoolTimeZone();
  const expiryField = useExpiryField(document, isTimeZoneLoading);
  const [certificate, setCertificate] = useState<IssuedCertificate | null>(null);

  const schema = useMemo(
    () => createCertificateIssueSchema({ invalidDate: t("invalidDate") }),
    [t],
  );
  const form = useForm<CertificateIssueFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { expires_at: "" },
  });
  const idempotencyKey = useIdempotencyKey(form);
  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CertificateIssueFormValues) =>
      Services.certificateRegistry.issueDocument(
        document.id,
        toIssueBody(values, timeZone),
        idempotencyKey.current(),
      ),
    knownFields: expiryField === "offered" ? ["expires_at"] : [],
    onSuccess: ({ certificate: issued, jobId }) => {
      track([issued.id], jobId);
      invalidate();
      setCertificate(issued);
    },
    onError: invalidate,
    fallbackMessage: tCommon("submitFailed"),
  });

  if (certificate) return <IssuedDialog certificate={certificate} onClose={onClose} />;
  return (
    <FormDialogLayout
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
      description={t("description", { document: documentName(document) })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("submitting")}
      submitLabel={t("confirm")}
      submitDisabled={expiryField === "loading"}
      holdOpenWhilePending
    >
      {expiryField === "loading" && (
        <div role="status">
          <span className="sr-only">{tCommon("loading")}</span>
          <Skeleton className="h-16 w-full" />
        </div>
      )}
      {expiryField === "offered" && (
        <FormTextField
          form={form}
          name="expires_at"
          type="date"
          label={t("expiresAt")}
          description={t(timeZone === undefined ? "noTimeZone" : "expiresAtHint")}
          disabled={timeZone === undefined}
        />
      )}
    </FormDialogLayout>
  );
}
