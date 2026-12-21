"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services } from "@/services";
import {
  createRejectDocumentSchema,
  type RejectDocumentValues,
} from "@/services/modules/admissions/application-documents/application-documents.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface RejectDocumentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  documentId: string;
}

/** Rejects an applicant's document; the reason is what the applicant is told. Mounted only
 * while open. */
export function RejectDocumentDialog({
  open,
  onOpenChange,
  documentId,
}: RejectDocumentDialogProps) {
  const t = useTranslations("admissions.applications.documents.reject");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const schema = useMemo(() => createRejectDocumentSchema(messages), [messages]);
  const form = useForm<RejectDocumentValues>({
    resolver: zodResolver(schema),
    defaultValues: { reason: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: RejectDocumentValues) =>
      Services.applicationDocuments.rejectApplicationDocument(documentId, {
        reason: values.reason,
      }),
    knownFields: ["reason"],
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("done"));
      onOpenChange(false);
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("submitting")}
      submitLabel={t("confirm")}
    >
      <FormTextField form={form} name="reason" label={t("reason")} />
    </FormDialogLayout>
  );
}
