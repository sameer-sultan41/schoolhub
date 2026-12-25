"use client";

import { useCallback, useState } from "react";

import { Container } from "@/app/(app)/shell/partials/common/container";
import type { CertificateDocumentRow } from "@/services";
import { BulkIssueDialog } from "./bulk-issue-dialog";
import { BulkPrepareDialog } from "./bulk-prepare-dialog";
import { BulkPrepareRun, type StartedBulkPrepare } from "./bulk-prepare-run";
import { BulkSubmitDialog } from "./bulk-submit-dialog";
import { DocumentActionDialog } from "./document-action-dialog";
import type { BulkDocumentAction, DocumentAction, OnDocumentAction } from "./document-actions";
import { DocumentDetailSheet } from "./document-detail-sheet";
import { DocumentsTable } from "./documents-table";
import { DocumentsToolbar } from "./documents-toolbar";
import { PrepareDialog } from "./prepare-dialog";

type OpenDialog =
  | { kind: "prepare" }
  | { kind: "prepareMany" }
  | { kind: "action"; action: DocumentAction; document: CertificateDocumentRow }
  | {
      kind: "bulk";
      action: BulkDocumentAction;
      documents: CertificateDocumentRow[];
      selectRows: (ids: readonly string[]) => void;
    };

/** The prepared documents: the list, one document's sheet, the dialogs both open, and the bulk
 * preparations started here. */
export function DocumentsScreen() {
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [runs, setRuns] = useState<StartedBulkPrepare[]>([]);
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
        {runs.length > 0 && (
          <div className="space-y-3 pb-5">
            {runs.map((run) => (
              <BulkPrepareRun
                key={run.jobId}
                run={run}
                onDismiss={() => {
                  setRuns((current) => current.filter(({ jobId }) => jobId !== run.jobId));
                }}
              />
            ))}
          </div>
        )}
      </Container>
      <Container>
        <DocumentsTable
          onOpen={setOpenedId}
          onAction={openAction}
          onBulkAction={(action, documents, selectRows) => {
            setDialog({ kind: "bulk", action, documents, selectRows });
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
      {dialog?.kind === "prepareMany" && (
        <BulkPrepareDialog
          onClose={closeDialog}
          onStarted={(run) => {
            closeDialog();
            setRuns((current) => [...current, run]);
          }}
        />
      )}
      {dialog?.kind === "action" && (
        <DocumentActionDialog
          action={dialog.action}
          document={dialog.document}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "bulk" && dialog.action === "submit" && (
        <BulkSubmitDialog
          documents={dialog.documents}
          onSettled={dialog.selectRows}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "bulk" && dialog.action === "issue" && (
        <BulkIssueDialog
          documents={dialog.documents}
          onSettled={dialog.selectRows}
          onClose={closeDialog}
        />
      )}
    </>
  );
}
