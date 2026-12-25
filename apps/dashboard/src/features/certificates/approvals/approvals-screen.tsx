"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";

import { Container } from "@/app/(app)/shell/partials/common/container";
import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import type { DecisionAction } from "@/components/decision-actions-column";
import type { CertificateApprovalRow, CertificateDocument } from "@/services";
import { ApprovalDecisionDialog } from "./approval-decision-dialog";
import { ApprovalDetailSheet } from "./approval-detail-sheet";
import { ApprovalsTable } from "./approvals-table";
import { BulkApproveDialog } from "./bulk-approve-dialog";

type DecidableDocument = CertificateApprovalRow | CertificateDocument;
type OpenDialog =
  | { kind: "decide"; action: DecisionAction; document: DecidableDocument }
  | {
      kind: "approveSelected";
      documents: CertificateApprovalRow[];
      selectRows: (ids: readonly string[]) => void;
    };

/** The documents waiting for the viewer: the queue, one document's sheet, and the decisions. It
 * reads the queue's own routes, so the approve key is all it needs. */
export function ApprovalsScreen() {
  const t = useTranslations("certificates.approvals");
  const [openedId, setOpenedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const closeDialog = () => {
    setDialog(null);
  };
  const closeSheet = () => {
    setOpenedId(null);
  };
  const openDecision = useCallback((document: DecidableDocument, action: DecisionAction) => {
    setDialog({ kind: "decide", action, document });
  }, []);

  return (
    <>
      <Container>
        <Toolbar>
          <ToolbarHeading title={t("title")} description={t("summary")} />
        </Toolbar>
      </Container>
      <Container>
        <ApprovalsTable
          onOpen={setOpenedId}
          onDecide={openDecision}
          onApproveSelected={(documents, selectRows) => {
            setDialog({ kind: "approveSelected", documents, selectRows });
          }}
        />
      </Container>
      <ApprovalDetailSheet documentId={openedId} onClose={closeSheet} onDecide={openDecision} />
      {dialog?.kind === "decide" && (
        <ApprovalDecisionDialog
          action={dialog.action}
          document={dialog.document}
          onDecided={closeSheet}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === "approveSelected" && (
        <BulkApproveDialog
          documents={dialog.documents}
          onSettled={dialog.selectRows}
          onClose={closeDialog}
        />
      )}
    </>
  );
}
