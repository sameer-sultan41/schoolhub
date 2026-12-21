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
import { Services, type LeaveBalanceRecord } from "@/services";
import {
  ADJUST_ERROR_FIELDS,
  ADJUST_REASON_MAX,
  LEAVE_BALANCES_QUERY_MODULE,
} from "@/services/modules/leave-balances/leave-balances-constant";
import {
  createAdjustBalanceSchema,
  type AdjustBalanceFormValues,
} from "@/services/modules/leave-balances/leave-balances.schema";

export interface AdjustBalanceDialogProps {
  balance: LeaveBalanceRecord;
  onOpenChange: (open: boolean) => void;
}

/**
 * Adds a signed change in whole or half days to one balance, with the reason the audit log keeps.
 * The server refuses one's own balance (422); the list never offers it.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function AdjustBalanceDialog({ balance, onOpenChange }: AdjustBalanceDialogProps) {
  const t = useTranslations("hr.balances.adjust");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LEAVE_BALANCES_QUERY_MODULE);

  const schema = useMemo(
    () => createAdjustBalanceSchema({ delta: t("deltaInvalid"), reason: t("reasonRequired") }),
    [t],
  );
  const form = useForm<AdjustBalanceFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { delta: "", reason: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: AdjustBalanceFormValues) =>
      Services.leaveBalances.adjustLeaveBalance(balance.id, values),
    knownFields: ADJUST_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("saved", { name: balance.staff_name }));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("title", { name: balance.staff_name, type: balance.leave_type_name })}
      description={t("description", { available: balance.available_days })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("submit")}
    >
      <FormTextField
        form={form}
        name="delta"
        label={t("delta")}
        description={t("deltaHint")}
        inputMode="decimal"
      />
      <FormTextField form={form} name="reason" label={t("reason")} maxLength={ADJUST_REASON_MAX} />
    </FormDialogLayout>
  );
}
