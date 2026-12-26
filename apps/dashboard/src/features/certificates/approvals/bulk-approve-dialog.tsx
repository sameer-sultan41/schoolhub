"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Label, Textarea } from "@schoolhub/ui";

import { BulkActionDialog } from "@/features/certificates/shared/bulk-action-dialog";
import { Services, type CertificateApprovalRow, type CertificateBulkOutcome } from "@/services";
import { CERTIFICATE_DOCUMENT_LIMITS } from "@/services/modules/certificate-documents/certificate-documents-constant";
import { waitingLevel } from "@/services/modules/certificate-documents/certificate-documents-helper";

export interface BulkApproveDialogProps {
  documents: readonly CertificateApprovalRow[];
  onSettled: (failedIds: string[]) => void;
  onClose: () => void;
}

/** Approves the step each ticked document showed, under one optional note. Mounted only while
 * open. */
export function BulkApproveDialog({ documents, onSettled, onClose }: BulkApproveDialogProps) {
  const t = useTranslations("certificates.approvals");
  const noteId = useId();
  const [note, setNote] = useState("");

  function describeDone(done: readonly CertificateBulkOutcome[]) {
    const waiting = done.filter((result) => result.outcome === "pending_approval").length;
    const finished = done.length - waiting;
    if (waiting === 0) return t("bulk.approved", { count: finished });
    return finished === 0
      ? t("bulk.nextStep", { count: waiting })
      : t("bulk.mixed", { finished, waiting });
  }

  return (
    <BulkActionDialog
      documents={documents}
      title={t("bulk.title", { count: documents.length })}
      description={t("bulk.description")}
      submitLabel={t("approve.submit")}
      action={() =>
        Services.certificateDocuments.bulkApproveDocuments(
          documents.map((document) => ({ id: document.id, level: waitingLevel(document) })),
          note,
        )
      }
      notFoundReason={t("noLongerYours")}
      describeDone={describeDone}
      onSettled={onSettled}
      onClose={onClose}
    >
      <div className="space-y-2">
        <Label htmlFor={noteId}>{t("approve.note")}</Label>
        <Textarea
          id={noteId}
          maxLength={CERTIFICATE_DOCUMENT_LIMITS.decisionNote}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
        <p className="text-sm text-muted-foreground">{t("bulk.noteHint")}</p>
      </div>
    </BulkActionDialog>
  );
}
