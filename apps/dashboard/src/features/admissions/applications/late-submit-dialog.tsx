"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { Services } from "@/services";
import type { SubmittedApplication } from "@/services";
import {
  APPLICATION_OVERRIDE_ERROR_FIELDS,
  APPLICATION_OVERRIDE_REASON_MAX,
} from "@/services/modules/admissions/applications/applications-constant";
import {
  createLateSubmitSchema,
  type LateSubmitValues,
} from "@/services/modules/admissions/applications/applications.schema";

export interface LateSubmitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applicationId: string;
  onSubmitted: (result: SubmittedApplication) => void;
}

/**
 * Submits an application to a campaign that no longer takes them. The campaign manager gives a
 * reason, which the server keeps in the override's audit entry. Mounted only while open, and
 * only for a holder of `admissions.campaign.update`.
 */
export function LateSubmitDialog({
  open,
  onOpenChange,
  applicationId,
  onSubmitted,
}: LateSubmitDialogProps) {
  const t = useTranslations("admissions.applications.late");
  const messages = useAdmissionsFormMessages();
  const schema = useMemo(() => createLateSubmitSchema(messages), [messages]);
  const form = useForm<LateSubmitValues>({
    resolver: zodResolver(schema),
    defaultValues: { override_reason: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: LateSubmitValues) =>
      Services.applications.submitApplication(applicationId, {
        override_reason: values.override_reason,
      }),
    knownFields: APPLICATION_OVERRIDE_ERROR_FIELDS,
    onSuccess: (result) => {
      onSubmitted(result);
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
      submitDisabled={form.watch("override_reason").trim() === ""}
    >
      <FormTextField
        form={form}
        name="override_reason"
        label={t("reason")}
        maxLength={APPLICATION_OVERRIDE_REASON_MAX}
      />
    </FormDialogLayout>
  );
}
