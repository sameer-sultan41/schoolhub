"use client";

import { useCallback, useState } from "react";

import { Container } from "@/app/(app)/shell/partials/common/container";
import type { CertificateDocumentRow } from "@/services";
import { BulkPrepareDialog } from "./bulk-prepare-dialog";
import { BulkSubmitDialog } from "./bulk-submit-dialog";
import { DocumentActionDialog } from "./document-action-dialog";
import type { DocumentAction, OnDocumentAction } from "./document-actions";
import { DocumentDetailSheet } from "./document-detail-sheet";
import { DocumentsTable } from "./documents-table";
import { DocumentsToolbar } from "./documents-toolbar";
import { PrepareDialog } from "./prepare-dialog";

type OpenDialog =
  | { kind: "prepare" }
  | { kind: "prepareMany" }
  | { kind: "action"; action: DocumentAction; document: CertificateDocumentRow }
  | {
      kind: "submitSelected";
      documents: CertificateDocumentRow[];
      selectRows: (ids: readonly string[]) => void;
    };

/** The prepared documents: the list, one document's sheet, and the dialogs both open. */
export function DocumentsScreen() {
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const closeDialog = () => {
    setDialog(null);
  };
  const openAction = useCallback<OnDocumentAction>((action, document) => {
    setDialog({ kind: "action", action, document });
  }, []);

  return (
    <>
      <Container>
        <DocumentsToolbar
          onPrepare={() => {
            setDialog({ kind: "prepare" });
          }}
          onPrepareMany={() => {
            setDialog({ kind: "prepareMany" });
          }}
        />
      </Container>
      <Container>
        <DocumentsTable
          onOpen={setOpenedId}
          onAction={openAction}
          onSubmitSelected={(documents, selectRows) => {
            setDialog({ kind: "submitSelected", documents, selectRows });
          }}
        />
      </Container>
      <DocumentDetailSheet
        documentId={openedId}
        onClose={() => {
          setOpenedId(null);
        }}
        onAction={openAction}
      />
      {dialog?.kind === "prepare" && (
        <PrepareDialog
          onClose={closeDialog}
          onPrepared={(document) => {
            closeDialog();
            setOpenedId(document.id);
          }}
        />
      )}
      {dialog?.kind === "prepareMany" && <BulkPrepareDialog onClose={closeDialog} />}
      {dialog?.kind === "action" && (
        <DocumentActionDialog
          action={dialog.action}
          document={dialog.document}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "submitSelected" && (
        <BulkSubmitDialog
          documents={dialog.documents}
          onSettled={dialog.selectRows}
          onClose={closeDialog}
        />
      )}
    </>
  );
}
