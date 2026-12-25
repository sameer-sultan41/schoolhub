"use client";

import type { CertificateDocumentRow } from "@/services";
import { CancelDialog } from "./cancel-dialog";
import type { DocumentAction } from "./document-actions";
import { EditDialog } from "./edit-dialog";
import { IssueDialog } from "./issue-dialog";
import { ReassignDialog } from "./reassign-dialog";
import { SubmitDialog } from "./submit-dialog";

export interface DocumentActionDialogProps {
  action: DocumentAction;
  document: CertificateDocumentRow;
  onClose: () => void;
}

/** The dialog of one document's action, the same from its row and from its sheet. */
export function DocumentActionDialog({ action, document, onClose }: DocumentActionDialogProps) {
  switch (action) {
    case "edit":
      return <EditDialog documentId={document.id} onClose={onClose} />;
    case "submit":
      return <SubmitDialog document={document} onClose={onClose} />;
    case "reassign":
      return <ReassignDialog document={document} onClose={onClose} />;
    case "issue":
      return <IssueDialog document={document} onClose={onClose} />;
    case "cancel":
      return <CancelDialog document={document} onClose={onClose} />;
  }
}
