"use client";

import { useMemo, type ReactNode } from "react";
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
import { resolveErrorMessage } from "@/lib/error-message";
import { Services, type CertificateDocumentRow } from "@/services";
import { CERTIFICATE_DOCUMENT_LIMITS } from "@/services/modules/certificate-documents/certificate-documents-constant";
import {
  createCertificateReassignSchema,
  type CertificateReassignFormValues,
} from "@/services/modules/certificate-documents/certificate-documents.schema";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import { useDocument, useEligibleApprovers } from "./use-document-queries";

const REASSIGN_FIELDS = ["assignee_user_id", "reason"] as const;

/** Gives the step a document waits at to one person who can decide it. The server refuses someone
 * who prepared the document unless nobody else can. Mounted only while open. */
export function ReassignDialog({
  document,
  onClose,
}: {
  document: CertificateDocumentRow;
  onClose: () => void;
}) {
  const t = useTranslations("certificates.documents.reassign");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const documentName = useDocumentName();
  const invalidate = useInvalidateModule(CERTIFICATES_QUERY_MODULE);
  const { data: currentUser } = useCurrentUser();
  // The row names no preparers, and may be older than the step it shows.
  const { data: detail } = useDocument(document.id);
  const approvers = useEligibleApprovers(document.id);

  const isWaiting = (detail ?? document).status === "pending_approval";
  const isPreparer = (detail?.preparer_ids ?? []).some((id) => isViewer(id, currentUser));
  const options = approvers.data ?? [];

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
    mutationFn: (values: CertificateReassignFormValues) =>
      Services.certificateDocuments.reassignDocument(document.id, values),
    knownFields: REASSIGN_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("done"));
      onClose();
    },
    onError: invalidate,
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
      description={t("description", { document: documentName(document) })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      holdOpenWhilePending
      submittingLabel={t("submitting")}
      submitLabel={t("submit")}
      submitDisabled={!isWaiting || options.length === 0}
    >
      {noticeText && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{noticeText}</AlertDescription>
        </Alert>
      )}
      {approvers.isError && !approvers.data ? (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{resolveErrorMessage(approvers.error, tErrors, t("approversFailed"))}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void approvers.refetch();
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
