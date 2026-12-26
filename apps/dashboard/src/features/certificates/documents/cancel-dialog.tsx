"use client";

import { useTranslations } from "next-intl";

import { ReasonDialog } from "@/components/reason-dialog";
import { Services, type CertificateDocumentRow } from "@/services";
import { CERTIFICATE_DOCUMENT_LIMITS } from "@/services/modules/certificate-documents/certificate-documents-constant";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";

const REASON_FIELDS = ["reason"] as const;

/** Cancels a document that isn't issued. Only the office's own draft can go without a reason: a
 * family is shown the one given for its request. Mounted only while open. */
export function CancelDialog({
  document,
  onClose,
}: {
  document: CertificateDocumentRow;
  onClose: () => void;
}) {
  const t = useTranslations("certificates.documents.cancel");
  const isPortalRequest = document.requested_in_portal;
  const isDraft = document.status === "draft";

  return (
    <ReasonDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
      intro={t(isPortalRequest ? "introPortal" : isDraft ? "introDraft" : "introSubmitted")}
      reasonLabel={t("reason")}
      reasonMax={CERTIFICATE_DOCUMENT_LIMITS.cancelReason}
      isReasonOptional={isDraft && !isPortalRequest}
      submitLabel={t("confirm")}
      doneMessage={t("done")}
      queryModule={CERTIFICATES_QUERY_MODULE}
      action={(reason) => Services.certificateDocuments.cancelDocument(document.id, reason)}
      refreshOnRefusal
      knownFields={REASON_FIELDS}
    />
  );
}
