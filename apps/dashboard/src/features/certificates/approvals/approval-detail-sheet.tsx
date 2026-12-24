"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import type { DecisionAction } from "@/components/decision-actions-column";
import { DocumentSheet } from "@/features/certificates/documents/document-sheet";
import { useWaitingDocument } from "@/features/certificates/documents/use-document-queries";
import { Services, type CertificateDocumentRow } from "@/services";

export interface ApprovalDetailSheetProps {
  /** The document to show; `null` closes the sheet. */
  documentId: string | null;
  onClose: () => void;
  onDecide: (document: CertificateDocumentRow, action: DecisionAction) => void;
}

/** One waiting document in full, read and previewed through the queue, and its decision. */
export function ApprovalDetailSheet({ documentId, onClose, onDecide }: ApprovalDetailSheetProps) {
  const t = useTranslations("certificates.approvals");
  const query = useWaitingDocument(documentId);

  return (
    <DocumentSheet
      open={documentId !== null}
      onClose={onClose}
      query={query}
      goneMessage={t("noLongerYours")}
      loadPdf={Services.certificateDocuments.previewWaitingDocument}
      actions={(document) => (
        <>
          <Button
            variant="outline"
            onClick={() => {
              onDecide(document, "reject");
            }}
          >
            {t("reject.submit")}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              onDecide(document, "approve");
            }}
          >
            {t("approve.submit")}
          </Button>
        </>
      )}
    />
  );
}
