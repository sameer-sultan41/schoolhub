"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Skeleton } from "@schoolhub/ui";

import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetFooter,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import { PdfPreviewButton } from "@/features/certificates/shared/pdf-preview-button";
import { useCurrentUser } from "@/hooks/use-current-user";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { Services } from "@/services";
import { allowedDocumentActions, TEMPLATE_VIEW, type OnDocumentAction } from "./document-actions";
import { DocumentDetailBody } from "./document-detail-body";
import { DocumentStateBadges } from "./document-status-badge";
import { useDocument, useDocumentTemplate } from "./use-document-queries";

export interface DocumentDetailSheetProps {
  /** The document to show; `null` closes the sheet. */
  documentId: string | null;
  onClose: () => void;
  onAction: OnDocumentAction;
}

/** One document in full, its PDF preview, and what can be done to it. */
export function DocumentDetailSheet({ documentId, onClose, onAction }: DocumentDetailSheetProps) {
  const t = useTranslations("certificates.documents");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: currentUser } = useCurrentUser();
  const query = useDocument(documentId);
  const document = query.data;
  const canReadTemplate = hasPermission(currentUser, TEMPLATE_VIEW);
  const template = useDocumentTemplate(
    canReadTemplate ? document?.document_template_id : undefined,
  );

  function body(): ReactNode {
    if (document) {
      return <DocumentDetailBody document={document} mergeFields={template.data?.merge_fields} />;
    }
    if (query.isError) {
      return (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{resolveErrorMessage(query.error, tErrors, t("detail.loadError"))}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void query.refetch();
              }}
            >
              {tCommon("retry")}
            </Button>
          </AlertDescription>
        </Alert>
      );
    }
    return <Skeleton className="h-48 w-full" />;
  }

  return (
    <ResponsiveSheet
      open={documentId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <ResponsiveSheetContent
        closeLabel={tCommon("close")}
        className="gap-0 p-0 sm:w-[480px] sm:max-w-none"
      >
        <div className="flex flex-col gap-1.5 border-b border-border px-6 py-5 pe-14">
          <ResponsiveSheetTitle className="text-lg font-semibold">
            {document?.template_name ?? t("detail.title")}
          </ResponsiveSheetTitle>
          {document?.subject_name && (
            <p className="text-sm text-muted-foreground">{document.subject_name}</p>
          )}
          {document && <DocumentStateBadges document={document} />}
        </div>
        <ResponsiveSheetBody className="flex min-h-0 grow flex-col gap-6 overflow-y-auto px-6 py-5">
          {body()}
        </ResponsiveSheetBody>
        {document && (
          <ResponsiveSheetFooter className="flex-row flex-wrap justify-end gap-2 border-t border-border px-6 py-4 sm:space-x-0">
            <PdfPreviewButton
              loadPdf={() => Services.certificateDocuments.previewDocument(document.id)}
            />
            {allowedDocumentActions(currentUser, document).map((action) => (
              <Button
                key={action}
                variant={action === "submit" ? "primary" : "outline"}
                onClick={() => {
                  onAction(action, document);
                }}
              >
                {t(`actions.${action}`)}
              </Button>
            ))}
          </ResponsiveSheetFooter>
        )}
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}
