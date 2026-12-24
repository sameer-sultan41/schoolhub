"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { DECISION_OUTCOME_LABEL_KEY } from "@/features/admissions/admissions-labels";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { enumLabel } from "@/lib/enum-label";
import { Services } from "@/services";
import { DECISION_OUTCOMES } from "@/services/modules/admissions/decisions/decisions-constant";
import { buildDraftDecisionInput } from "@/services/modules/admissions/decisions/decisions-helper";
import {
  createDraftDecisionSchema,
  type DraftDecisionValues,
} from "@/services/modules/admissions/decisions/decisions.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

const ACCEPTED = "accepted";

export interface DraftDecisionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applicationId: string;
}

/**
 * Drafts an admission decision for approval (AI drafts, humans publish: a draft reaches no
 * applicant until an approver confirms it). An acceptance may carry the date its offer lapses.
 * Mounted only while open.
 */
export function DraftDecisionDialog({
  open,
  onOpenChange,
  applicationId,
}: DraftDecisionDialogProps) {
  const t = useTranslations("admissions");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const schema = useMemo(() => createDraftDecisionSchema(messages), [messages]);
  const form = useForm<DraftDecisionValues>({
    resolver: zodResolver(schema),
    defaultValues: { decision: "", reason: "", offer_expires_at: "" },
  });
  const decision = useWatch({ control: form.control, name: "decision" });
  const outcomeOptions = useMemo(
    () =>
      DECISION_OUTCOMES.map((value) => ({
        id: value,
        name: enumLabel(t, DECISION_OUTCOME_LABEL_KEY, value),
      })),
    [t],
  );

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: DraftDecisionValues) =>
      Services.admissionDecisions.draftDecision(buildDraftDecisionInput(applicationId, values)),
    knownFields: ["decision", "reason", "offer_expires_at"],
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("applications.decision.drafted"));
      onOpenChange(false);
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("applications.decision.title")}
      description={t("applications.decision.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("applications.decision.submitting")}
      submitLabel={t("applications.decision.submit")}
    >
      <FormSelectField
        form={form}
        name="decision"
        label={t("applications.decision.outcome")}
        placeholder={t("applications.decision.outcome")}
        options={outcomeOptions}
      />
      <FormTextField form={form} name="reason" label={t("applications.decision.reason")} />
      {decision === ACCEPTED && (
        <FormTextField
          form={form}
          name="offer_expires_at"
          type="datetime-local"
          label={t("applications.decision.offerExpires")}
        />
      )}
    </FormDialogLayout>
  );
}
