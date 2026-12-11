"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type EnquiryRecord } from "@/services";
import { ENQUIRY_NAME_MAX } from "@/services/modules/admissions/enquiries/enquiries-constant";
import {
  createConvertEnquirySchema,
  type ConvertEnquiryValues,
} from "@/services/modules/admissions/enquiries/enquiries.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";

export interface ConvertEnquiryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: EnquiryRecord;
}

/**
 * Promotes an open enquiry to a lead (`:convert-to-lead`). The lead takes the enquiry's contact,
 * class, campaign and child; the child's name is asked for only when the enquiry has none, since
 * the API needs one (400 without). Mounted by the table only while open.
 */
export function ConvertEnquiryDialog({ open, onOpenChange, record }: ConvertEnquiryDialogProps) {
  const t = useTranslations("admissions.enquiries");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const needsName = !record.child_name;

  const schema = useMemo(
    () => createConvertEnquirySchema(messages, needsName),
    [messages, needsName],
  );
  const form = useForm<ConvertEnquiryValues>({
    resolver: zodResolver(schema),
    defaultValues: { student_name: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: ConvertEnquiryValues) =>
      Services.enquiries.convertEnquiryToLead(
        record.id,
        needsName ? { student_name: values.student_name.trim() } : {},
      ),
    knownFields: ["student_name"],
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("convert.converted"));
      onOpenChange(false);
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("convert.title", { name: record.enquirer_name })}
      description={t("convert.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submitLabel={t("convert.confirm")}
      submittingLabel={t("convert.submitting")}
    >
      {needsName && (
        <FormTextField
          form={form}
          name="student_name"
          label={t("convert.studentName")}
          description={t("convert.studentNameHint")}
          maxLength={ENQUIRY_NAME_MAX}
        />
      )}
    </FormDialogLayout>
  );
}
