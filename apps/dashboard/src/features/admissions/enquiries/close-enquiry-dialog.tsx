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
import { Services, type EnquiryRecord } from "@/services";
import { ENQUIRY_CLOSED_REASON_MAX } from "@/services/modules/admissions/enquiries/enquiries-constant";
import {
  createCloseEnquirySchema,
  type CloseEnquiryValues,
} from "@/services/modules/admissions/enquiries/enquiries.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface CloseEnquiryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: EnquiryRecord;
}

/**
 * Closes an open enquiry with a reason (the API refuses `closed` without one, 400). A closed
 * enquiry refuses later edits. Mounted by the table only while open.
 */
export function CloseEnquiryDialog({ open, onOpenChange, record }: CloseEnquiryDialogProps) {
  const t = useTranslations("admissions.enquiries");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);

  const schema = useMemo(() => createCloseEnquirySchema(messages), [messages]);
  const form = useForm<CloseEnquiryValues>({
    resolver: zodResolver(schema),
    defaultValues: { closed_reason: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: CloseEnquiryValues) =>
      Services.enquiries.updateEnquiry(record.id, {
        status: "closed",
        closed_reason: values.closed_reason.trim(),
      }),
    knownFields: ["closed_reason"],
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("close.closed"));
      onOpenChange(false);
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("close.title", { name: record.enquirer_name })}
      description={t("close.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submitLabel={t("close.confirm")}
      submittingLabel={t("close.submitting")}
    >
      <FormTextField
        form={form}
        name="closed_reason"
        label={t("close.reason")}
        maxLength={ENQUIRY_CLOSED_REASON_MAX}
      />
    </FormDialogLayout>
  );
}
