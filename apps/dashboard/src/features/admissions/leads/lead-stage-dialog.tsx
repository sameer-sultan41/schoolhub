"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { LEAD_STAGE_STYLE } from "@/features/admissions/admissions-labels";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { enumLabel } from "@/lib/enum-label";
import { Services, type LeadRecord } from "@/services";
import {
  LEAD_LOST_REASON_MAX,
  LEAD_LOST_STAGE,
  LEAD_SETTABLE_STAGES,
  LEAD_STAGE_ERROR_FIELDS,
} from "@/services/modules/admissions/leads/leads-constant";
import {
  buildLeadFollowUpInput,
  buildLeadStageInput,
  isFollowUpOnlyLead,
  leadToStageValues,
} from "@/services/modules/admissions/leads/leads-helper";
import {
  createLeadStageSchema,
  type LeadStageValues,
} from "@/services/modules/admissions/leads/leads.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface LeadStageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: LeadRecord;
}

/**
 * Moves a lead along the pipeline and sets its next follow-up. Only the stages a PATCH may set are
 * offered; `lost` asks for a reason, which the API also requires. An `application_started` lead
 * gets the follow-up alone. Moving the follow-up re-arms its reminder on the server (D10).
 *
 * Mounting contract: the table mounts this only while open, prefilled from the row it holds.
 */
export function LeadStageDialog({ open, onOpenChange, record }: LeadStageDialogProps) {
  const t = useTranslations("admissions");
  const tCommon = useTranslations("common");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);

  const stageOptions = useMemo(
    () =>
      LEAD_SETTABLE_STAGES.map((value) => ({
        id: value,
        name: enumLabel(t, LEAD_STAGE_STYLE.labels, value),
      })),
    [t],
  );
  const schema = useMemo(() => createLeadStageSchema(messages), [messages]);
  const form = useForm<LeadStageValues>({
    resolver: zodResolver(schema),
    defaultValues: leadToStageValues(record),
  });
  const stage = useWatch({ control: form.control, name: "stage" });
  const { dirtyFields } = form.formState;
  const followUpOnly = isFollowUpOnlyLead(record);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: LeadStageValues) =>
      Services.leads.updateLead(
        record.id,
        followUpOnly ? buildLeadFollowUpInput(values) : buildLeadStageInput(values, dirtyFields),
      ),
    knownFields: LEAD_STAGE_ERROR_FIELDS,
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("leads.stage.saved"));
      onOpenChange(false);
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("leads.stage.title", { name: record.student_name })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
    >
      {!followUpOnly && (
        <FormSelectField
          form={form}
          name="stage"
          label={t("leads.stage.stage")}
          placeholder={t("leads.stage.stage")}
          options={stageOptions}
        />
      )}
      {!followUpOnly && stage === LEAD_LOST_STAGE && (
        <FormTextField
          form={form}
          name="lost_reason"
          label={t("leads.stage.lostReason")}
          maxLength={LEAD_LOST_REASON_MAX}
        />
      )}
      <FormTextField
        form={form}
        name="next_follow_up_at"
        type="datetime-local"
        label={t("leads.stage.nextFollowUp")}
      />
    </FormDialogLayout>
  );
}
