"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useAdmissionsFormMessages } from "@/features/admissions/use-admissions-form-messages";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { ApiError, Services } from "@/services";
import {
  DECISION_REASON_MAX,
  SEAT_TARGET_EXCEEDED_CODE,
} from "@/services/modules/admissions/decisions/decisions-constant";
import {
  createApproveDecisionSchema,
  type ApproveDecisionValues,
} from "@/services/modules/admissions/decisions/decisions.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface ApproveDecisionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  decisionId: string;
  applicantName: string;
}

/** Approves a drafted decision. Past the campaign's seat target the API refuses with
 * `seat_target_exceeded`; the dialog then stays open and asks for an override reason. Mounted
 * only while open. */
export function ApproveDecisionDialog({
  open,
  onOpenChange,
  decisionId,
  applicantName,
}: ApproveDecisionDialogProps) {
  const t = useTranslations("admissions.decisions");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const [needsReason, setNeedsReason] = useState(false);
  const schema = useMemo(
    () => createApproveDecisionSchema(messages, { reasonRequired: needsReason }),
    [messages, needsReason],
  );
  const form = useForm<ApproveDecisionValues>({
    resolver: zodResolver(schema),
    defaultValues: { seat_override_reason: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: ApproveDecisionValues) =>
      Services.admissionDecisions.approveDecision(decisionId, {
        seat_override_reason: values.seat_override_reason,
      }),
    knownFields: ["seat_override_reason"],
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("approve.done"));
      onOpenChange(false);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === SEAT_TARGET_EXCEEDED_CODE) {
        setNeedsReason(true);
      }
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("approve.title", { name: applicantName })}
      description={t("approve.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("approve.submitting")}
      submitLabel={t("approve.submit")}
    >
      {needsReason && (
        <>
          <p className="text-sm text-muted-foreground">{t("approve.seatHint")}</p>
          <FormTextField
            form={form}
            name="seat_override_reason"
            label={t("approve.seatReason")}
            maxLength={DECISION_REASON_MAX}
          />
        </>
      )}
    </FormDialogLayout>
  );
}
