"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

import { useRenderJobs } from "@/features/certificates/registry/use-render-jobs";
import { BulkActionDialog } from "@/features/certificates/shared/bulk-action-dialog";
import { Services, type CertificateDocumentRow } from "@/services";
import { isBulkItemDone } from "@/services/modules/certificate-documents/certificate-documents-helper";

export interface BulkIssueDialogProps {
  documents: readonly CertificateDocumentRow[];
  onSettled: (failedIds: string[]) => void;
  onClose: () => void;
}

/** Issues the ticked approved documents, none with an expiry: the API takes no date for a group.
 * Mounted only while open. */
export function BulkIssueDialog({ documents, onSettled, onClose }: BulkIssueDialogProps) {
  const t = useTranslations("certificates.documents.bulkIssue");
  const { track } = useRenderJobs();
  // One key for as long as the dialog is open: a retry after a lost answer issues nothing twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  async function issue(ids: string[]) {
    const { results, jobId } = await Services.certificateRegistry.bulkIssueDocuments(
      ids,
      idempotencyKey,
    );
    if (jobId !== null) {
      track(
        results.filter(isBulkItemDone).map((result) => result.id),
        jobId,
      );
    }
    return results;
  }

  return (
    <BulkActionDialog
      documents={documents}
      title={t("title", { count: documents.length })}
      description={t("description")}
      submitLabel={t("confirm")}
      action={issue}
      describeDone={(done) => t("done", { count: done.length })}
      onSettled={onSettled}
      onClose={onClose}
    />
  );
}
