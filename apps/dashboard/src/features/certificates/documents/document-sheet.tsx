"use client";

import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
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
import { ApiError, type CertificateDocument } from "@/services";
import { TEMPLATE_VIEW } from "./document-actions";
import { DocumentDetailBody } from "./document-detail-body";
import { DocumentStateBadges } from "./document-status-badge";
import { useDocumentTemplate } from "./use-document-queries";

export interface DocumentSheetProps {
  open: boolean;
  onClose: () => void;
  query: UseQueryResult<CertificateDocument>;
  /** Shown in place of the document once the server no longer has it for the viewer. */
  goneMessage: string;
  loadPdf: (id: string) => Promise<Blob>;
  /** The buttons after the preview's. */
  actions: (document: CertificateDocument) => ReactNode;
}

/** One document in full, its PDF preview, and what the opening screen offers to do with it. */
export function DocumentSheet({
  open,
  onClose,
  query,
  goneMessage,
  loadPdf,
  actions,
}: DocumentSheetProps) {
  const t = useTranslations("certificates.documents");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: currentUser } = useCurrentUser();
  // A refetch's 404 leaves the copy read before it in the cache; it is no longer the viewer's.
  const isGone = query.error instanceof ApiError && query.error.status === 404;
  const document = isGone ? undefined : query.data;
  const template = useDocumentTemplate(
    hasPermission(currentUser, TEMPLATE_VIEW) ? document?.document_template_id : undefined,
  );

  function body(): ReactNode {
    if (document) {
      return <DocumentDetailBody document={document} mergeFields={template.data?.merge_fields} />;
    }
    if (isGone) {
      return (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{goneMessage}</AlertDescription>
        </Alert>
      );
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
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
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
            <PdfPreviewButton loadPdf={() => loadPdf(document.id)} />
            {actions(document)}
          </ResponsiveSheetFooter>
        )}
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}
