"use client";

import { useTranslations } from "next-intl";

import { BulkActionDialog } from "@/features/certificates/shared/bulk-action-dialog";
import { Services, type CertificateBulkOutcome, type CertificateDocumentRow } from "@/services";

export interface BulkSubmitDialogProps {
  documents: readonly CertificateDocumentRow[];
  onSettled: (failedIds: string[]) => void;
  onClose: () => void;
}

/** Sends the ticked drafts for approval. Mounted only while open. */
export function BulkSubmitDialog({ documents, onSettled, onClose }: BulkSubmitDialogProps) {
  const t = useTranslations("certificates.documents.bulkSubmit");

  function describeDone(done: readonly CertificateBulkOutcome[]) {
    const approved = done.filter((result) => result.outcome === "approved").length;
    const sent = done.length - approved;
    if (approved === 0) return t("sent", { count: sent });
    return sent === 0 ? t("approved", { count: approved }) : t("mixed", { sent, approved });
  }

  return (
    <BulkActionDialog
      documents={documents}
      title={t("title", { count: documents.length })}
      description={t("description")}
      submitLabel={t("confirm")}
      action={Services.certificateDocuments.bulkSubmitDocuments}
      describeDone={describeDone}
      onSettled={onSettled}
      onClose={onClose}
    />
  );
}
