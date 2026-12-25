"use client";

import { useTranslations } from "next-intl";

import type { DecisionAction } from "@/components/decision-actions-column";
import { DecisionDialog } from "@/components/decision-dialog";
import { useDocumentName } from "@/features/certificates/shared/use-document-name";
import {
  ApiError,
  Services,
  type CertificateApprovalRow,
  type CertificateDocument,
} from "@/services";
import { CERTIFICATE_DOCUMENT_LIMITS } from "@/services/modules/certificate-documents/certificate-documents-constant";
import {
  approvalResult,
  waitingLevel,
} from "@/services/modules/certificate-documents/certificate-documents-helper";
import {
  createCertificateApproveSchema,
  createCertificateRejectSchema,
} from "@/services/modules/certificate-documents/certificate-documents.schema";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";

export interface ApprovalDecisionDialogProps {
  /** The document as the user saw it: a decision is for the step it showed. */
  document: CertificateApprovalRow | CertificateDocument;
  action: DecisionAction;
  onDecided: () => void;
  onClose: () => void;
}

/** Approves or rejects the step a document waits at: a note is optional, a reason is not. Mounted
 * only while open. */
export function ApprovalDecisionDialog({
  document,
  action,
  onDecided,
  onClose,
}: ApprovalDecisionDialogProps) {
  const t = useTranslations("certificates.approvals");
  const documentName = useDocumentName();
  const isReject = action === "reject";
  const level = waitingLevel(document);
  const field = isReject ? "reason" : "note";
  const noteHint = isReject
    ? t(document.requested_in_portal ? "reject.reasonHintPortal" : "reject.reasonHint")
    : t("approve.noteHint");

  return (
    <DecisionDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      copy={{
        title: t(`${action}.title`),
        description: t(`${action}.description`, { document: documentName(document) }),
        submit: t(`${action}.submit`),
        submitting: t(`${action}.submitting`),
        note: t(`${action}.${field}`),
        noteHint,
        noteTooLong: t("noteTooLong"),
        noteRequired: t("reject.reasonRequired"),
      }}
      createSchema={isReject ? createCertificateRejectSchema : createCertificateApproveSchema}
      noteField={field}
      noteMaxLength={CERTIFICATE_DOCUMENT_LIMITS.decisionNote}
      knownFields={[field]}
      decide={(note) =>
        isReject
          ? Services.certificateDocuments.rejectDocument(document.id, level, note)
          : Services.certificateDocuments.approveDocument(document.id, level, note)
      }
      queueModule={CERTIFICATES_QUERY_MODULE}
      refreshOnRefusal
      // Somebody else decided it: without the view key the document is no longer the viewer's.
      describeError={(error) =>
        error instanceof ApiError && error.status === 404 ? t("noLongerYours") : undefined
      }
      successMessage={(decided) =>
        isReject ? t("reject.done") : t(`approve.done.${approvalResult(decided)}`)
      }
      onDecided={onDecided}
    />
  );
}
