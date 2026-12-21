"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { Checkbox, Label } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { Services } from "@/services";
import type { SubmittedApplication } from "@/services";

export interface LateSubmitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applicationId: string;
  onSubmitted: (result: SubmittedApplication) => void;
}

/**
 * Submits an application to a campaign that no longer takes them. A campaign manager must
 * tick the override first: the API takes no reason for it, so the tick is the whole record of
 * the decision. Mounted only while open, and only for a holder of `admissions.campaign.update`.
 */
export function LateSubmitDialog({
  open,
  onOpenChange,
  applicationId,
  onSubmitted,
}: LateSubmitDialogProps) {
  const t = useTranslations("admissions.applications.late");
  const messages = useAdmissionsFormMessages();
  const [override, setOverride] = useState(false);
  const form = useForm<Record<string, never>>({ defaultValues: {} });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: () => Services.applications.submitApplication(applicationId),
    knownFields: [],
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
      submitDisabled={!override}
    >
      <div className="flex items-center gap-2">
        <Checkbox
          id="late-submit-override"
          checked={override}
          onCheckedChange={(checked) => {
            setOverride(checked === true);
          }}
        />
        <Label htmlFor="late-submit-override">{t("override")}</Label>
      </div>
    </FormDialogLayout>
  );
}
