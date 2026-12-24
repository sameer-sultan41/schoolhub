"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useDocumentName } from "@/features/certificates/shared/use-document-name";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type CertificateDocumentRow } from "@/services";
import { submissionResult } from "@/services/modules/certificate-documents/certificate-documents-helper";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";

/** Sends a draft for approval and says what the server did with it. Mounted only while open. */
export function SubmitDialog({
  document,
  onClose,
}: {
  document: CertificateDocumentRow;
  onClose: () => void;
}) {
  const t = useTranslations("certificates.documents.submit");
  const tCommon = useTranslations("common");
  const documentName = useDocumentName();
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.certificateDocuments.submitDocument(document.id),
    onSuccess: (submitted) => {
      invalidate();
      toast.success(t(`result.${submissionResult(submitted)}`));
      onClose();
    },
    onRefused: invalidate,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
      description={t("description", { document: documentName(document) })}
      confirmLabel={t("confirm")}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
