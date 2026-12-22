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
  APPLICATION_WITHDRAW_ERROR_FIELDS,
  APPLICATION_WITHDRAW_REASON_MAX,
} from "@/services/modules/admissions/applications/applications-constant";
import {
  createWithdrawApplicationSchema,
  type WithdrawApplicationValues,
} from "@/services/modules/admissions/applications/applications.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface WithdrawApplicationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applicationId: string;
  applicantName: string;
}

/** Withdraws an application; the API requires the reason. Mounted only while open. */
export function WithdrawApplicationDialog({
  open,
  onOpenChange,
  applicationId,
  applicantName,
}: WithdrawApplicationDialogProps) {
  const t = useTranslations("admissions.applications.withdraw");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const schema = useMemo(() => createWithdrawApplicationSchema(messages), [messages]);
  const form = useForm<WithdrawApplicationValues>({
    resolver: zodResolver(schema),
    defaultValues: { reason: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: WithdrawApplicationValues) =>
      Services.applications.withdrawApplication(applicationId, { reason: values.reason }),
    knownFields: APPLICATION_WITHDRAW_ERROR_FIELDS,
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
      title={t("title", { name: applicantName })}
      description={t("description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("submitting")}
      submitLabel={t("confirm")}
    >
      <FormTextField
        form={form}
        name="reason"
        label={t("reason")}
        maxLength={APPLICATION_WITHDRAW_REASON_MAX}
      />
    </FormDialogLayout>
  );
}
