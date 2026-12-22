"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@schoolhub/ui";
import { Upload } from "lucide-react";

import {
  DOCUMENT_TYPE_LABEL_KEY,
  DOCUMENT_VERIFICATION_STYLE,
} from "@/features/admissions/admissions-labels";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { enumLabel } from "@/lib/enum-label";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { downloadFile } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { Services, type ApplicationDocumentRecord } from "@/services";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { RejectDocumentDialog } from "./reject-document-dialog";
import { UploadDocumentDialog } from "./upload-document-dialog";

export interface ApplicationDocumentsTabProps {
  applicationId: string;
  documents: readonly ApplicationDocumentRecord[];
}

/**
 * The application's documents with their verification state. Verifying, rejecting (with the
 * reason the applicant is told) and uploading on the applicant's behalf need
 * `admissions.application-document.verify`; a document already ruled on offers no second verdict.
 */
export function ApplicationDocumentsTab({
  applicationId,
  documents,
}: ApplicationDocumentsTabProps) {
  const t = useTranslations("admissions");
  const tErrors = useTranslations("errors");
  const { data: user } = useCurrentUser();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const canVerify = hasPermission(user, "admissions.application-document.verify");
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const verify = useMutation({
    mutationFn: (id: string) => Services.applicationDocuments.verifyApplicationDocument(id),
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("applications.documents.verified"));
    },
    onError: (error) => {
      toast.error(
        resolveErrorMessage(
          foldUnknownFieldErrors(error),
          tErrors,
          t("applications.documents.verifyFailed"),
          NON_FIELD,
        ),
      );
    },
  });
  const download = useMutation({
    mutationFn: async (id: string) => {
      const { download_url: url } =
        await Services.applicationDocuments.fetchApplicationDocumentDownload(id);
      downloadFile(url);
    },
    onError: () => {
      toast.error(t("applications.documents.downloadFailed"));
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("applications.documents.title")}</CardTitle>
        {canVerify && (
          <Button
            variant="outline"
            onClick={() => {
              setUploading(true);
            }}
          >
            <Upload aria-hidden="true" />
            {t("applications.documents.upload.title")}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {documents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("applications.documents.empty")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {documents.map((document) => {
              const name =
                document.title || enumLabel(t, DOCUMENT_TYPE_LABEL_KEY, document.document_type);
              return (
                <li key={document.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{name}</span>
                      <AdmissionsStatusBadge
                        status={document.verification_status}
                        style={DOCUMENT_VERIFICATION_STYLE}
                      />
                    </div>
                    <Button
                      variant="ghost"
                      className="h-auto p-0 underline"
                      disabled={download.isPending}
                      onClick={() => {
                        download.mutate(document.id);
                      }}
                    >
                      {document.file_name}
                    </Button>
                    {document.verification_status === "rejected" && document.rejection_reason && (
                      <p className="text-sm text-destructive">{document.rejection_reason}</p>
                    )}
                  </div>
                  {canVerify && document.verification_status === "pending" && (
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        aria-label={t("applications.documents.verifyRow", { name })}
                        disabled={verify.isPending}
                        onClick={() => {
                          verify.mutate(document.id);
                        }}
                      >
                        {t("applications.documents.verify")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={t("applications.documents.rejectRow", { name })}
                        onClick={() => {
                          setRejecting(document.id);
                        }}
                      >
                        {t("applications.documents.rejectAction")}
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
      {rejecting !== null && (
        <RejectDocumentDialog
          open
          onOpenChange={(open) => {
            if (!open) setRejecting(null);
          }}
          documentId={rejecting}
        />
      )}
      {uploading && (
        <UploadDocumentDialog
          open
          onOpenChange={(open) => {
            if (!open) setUploading(false);
          }}
          applicationId={applicationId}
        />
      )}
    </Card>
  );
}
