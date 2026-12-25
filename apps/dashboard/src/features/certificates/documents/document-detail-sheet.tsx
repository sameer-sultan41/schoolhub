"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { useCurrentUser } from "@/hooks/use-current-user";
import { Services } from "@/services";
import { allowedDocumentActions, type OnDocumentAction } from "./document-actions";
import { DocumentSheet } from "./document-sheet";
import { useDocument } from "./use-document-queries";

export interface DocumentDetailSheetProps {
  /** The document to show; `null` closes the sheet. */
  documentId: string | null;
  onClose: () => void;
  onAction: OnDocumentAction;
}

/** One document in full, its PDF preview, and what can be done to it. */
export function DocumentDetailSheet({ documentId, onClose, onAction }: DocumentDetailSheetProps) {
  const t = useTranslations("certificates.documents");
  const { data: currentUser } = useCurrentUser();
  const query = useDocument(documentId);

  return (
    <DocumentSheet
      open={documentId !== null}
      onClose={onClose}
      query={query}
      goneMessage={t("bulkResult.notFound")}
      loadPdf={Services.certificateDocuments.previewDocument}
      actions={(document) =>
        allowedDocumentActions(currentUser, document).map((action) => (
          <Button
            key={action}
            variant={action === "submit" || action === "issue" ? "primary" : "outline"}
            onClick={() => {
              onAction(action, document);
            }}
          >
            {t(`actions.${action}`)}
          </Button>
        ))
      }
    />
  );
}
