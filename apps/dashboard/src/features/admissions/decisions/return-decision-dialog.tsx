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
import { DECISION_COMMENT_MAX } from "@/services/modules/admissions/decisions/decisions-constant";
import {
  createReturnDecisionSchema,
  type ReturnDecisionValues,
} from "@/services/modules/admissions/decisions/decisions.schema";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

export interface ReturnDecisionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  decisionId: string;
  applicantName: string;
}

/** Sends a drafted decision back to its drafter with a comment. Mounted only while open. */
export function ReturnDecisionDialog({
  open,
  onOpenChange,
  decisionId,
  applicantName,
}: ReturnDecisionDialogProps) {
  const t = useTranslations("admissions.decisions");
  const messages = useAdmissionsFormMessages();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const schema = useMemo(() => createReturnDecisionSchema(messages), [messages]);
  const form = useForm<ReturnDecisionValues>({
    resolver: zodResolver(schema),
    defaultValues: { comment: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: ReturnDecisionValues) =>
      Services.admissionDecisions.returnDecision(decisionId, { comment: values.comment }),
    knownFields: ["comment"],
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("return.done"));
      onOpenChange(false);
    },
    fallbackMessage: messages.submitFailed,
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("return.title", { name: applicantName })}
      description={t("return.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("return.submitting")}
      submitLabel={t("return.submit")}
    >
      <FormTextField
        form={form}
        name="comment"
        label={t("return.comment")}
        maxLength={DECISION_COMMENT_MAX}
      />
    </FormDialogLayout>
  );
}
