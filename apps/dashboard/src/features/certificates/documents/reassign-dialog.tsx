"use client";

import { useMemo, useState, type ReactNode } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import {
  Alert,
  AlertDescription,
  Button,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Textarea,
} from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { useDocumentName } from "@/features/certificates/shared/use-document-name";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { isViewer } from "@/lib/approval-queue";
import { HTTP_STATUS_CONFLICT } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { keepServerMessage } from "@/lib/keep-server-message";
import {
  ApiError,
  Services,
  type CertificateDocument,
  type CertificateDocumentRow,
} from "@/services";
import { CERTIFICATE_DOCUMENT_LIMITS } from "@/services/modules/certificate-documents/certificate-documents-constant";
import { waitingLevel } from "@/services/modules/certificate-documents/certificate-documents-helper";
import {
  createCertificateReassignSchema,
  type CertificateReassignFormValues,
} from "@/services/modules/certificate-documents/certificate-documents.schema";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import { useDocument, useEligibleApprovers } from "./use-document-queries";

const REASSIGN_FIELDS = ["assignee_user_id", "reason"] as const;

function isConflict(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === HTTP_STATUS_CONFLICT;
}

/** Gives the step a document waits at to one person who can decide it. The server refuses someone
 * who prepared the document unless nobody else can. Mounted only while open. */
export function ReassignDialog({
  document,
  onClose,
}: {
  /** From a sheet, the document in full: the step it showed is the one reassigned. */
  document: CertificateDocumentRow | CertificateDocument;
  onClose: () => void;
}) {
  const t = useTranslations("certificates.documents.reassign");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const documentName = useDocumentName();
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const { data: currentUser } = useCurrentUser();
  // The row names no preparers, and may be older than the step it shows.
  const detailQuery = useDocument(document.id);
  const detail = detailQuery.data;
  const approvers = useEligibleApprovers(document.id);

  const isWaiting = (detail ?? document).status === "pending_approval";
  // The step this dialog names, kept through every refetch. A row shows none, so the first read
  // gives it. Once the document has moved on, the dialog must be opened again.
  const [seenLevel, setSeenLevel] = useState<number | null>(() =>
    "approvals" in document ? waitingLevel(document) : null,
  );
  const [hasMovedOn, setHasMovedOn] = useState(false);
  const steps = "approvals" in document ? document.approvals : detail?.approvals;
  if (seenLevel === null && detail && isWaiting && detailQuery.isFetchedAfterMount) {
    setSeenLevel(waitingLevel(detail));
  }
  const isPreparer = (detail?.preparer_ids ?? []).some((id) => isViewer(id, currentUser));
  const options = approvers.data ?? [];
  // Without the document there is no step to name, so a failed read is shown too.
  const failed = [detailQuery, approvers].filter((query) => query.isError && !query.data);

  const schema = useMemo(
    () => createCertificateReassignSchema({ required: t("assigneeRequired") }),
    [t],
  );
  const form = useForm<CertificateReassignFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { assignee_user_id: "", reason: "" },
  });
  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: CertificateReassignFormValues) => {
      try {
        return await Services.certificateDocuments.reassignDocument(document.id, {
          ...values,
          level: seenLevel ?? 0,
        });
      } catch (error) {
        throw isConflict(error) ? keepServerMessage(error) : error;
      }
    },
    knownFields: REASSIGN_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("done"));
      onClose();
    },
    onError: (error) => {
      invalidate();
      if (isConflict(error)) setHasMovedOn(true);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  function notice(): ReactNode {
    if (!isWaiting) return t("notWaiting");
    if (approvers.data?.length === 0) return t("nobody");
    return isPreparer ? t("preparer") : null;
  }
  const noticeText = notice();

  return (
    <FormDialogLayout
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("title")}
      description={
        seenLevel === null || !steps
          ? t("description", { document: documentName(document) })
          : t("descriptionStep", {
              document: documentName(document),
              level: seenLevel,
              total: steps.length,
            })
      }
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      holdOpenWhilePending
      submittingLabel={t("submitting")}
      submitLabel={t("submit")}
      submitDisabled={hasMovedOn || seenLevel === null || !isWaiting || options.length === 0}
    >
      {noticeText && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{noticeText}</AlertDescription>
        </Alert>
      )}
      {failed[0] ? (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{resolveErrorMessage(failed[0].error, tErrors, t("approversFailed"))}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                for (const query of failed) void query.refetch();
              }}
            >
              {tCommon("retry")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <FormSelectField
          form={form}
          name="assignee_user_id"
          label={t("assignee")}
          placeholder={approvers.isPending ? tCommon("loading") : t("choose")}
          disabled={!isWaiting || options.length === 0}
          options={options.map(({ id, name }) => ({ id, name: name || t("unnamed") }))}
        />
      )}
      <FormField
        control={form.control}
        name="reason"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("reason")}</FormLabel>
            <FormControl>
              <Textarea maxLength={CERTIFICATE_DOCUMENT_LIMITS.decisionNote} {...field} />
            </FormControl>
            <FormDescription>{t("reasonHint")}</FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialogLayout>
  );
}
