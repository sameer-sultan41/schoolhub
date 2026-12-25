"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { FormTextField } from "@/components/form-text-field";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import {
  useCampuses,
  useDepartments,
  useDesignations,
  useLeaveTypeCatalogue,
} from "@/hooks/use-reference-data";
import { todayIsoDate } from "@/lib/helpers";
import { Services, type LeavePolicyRecord } from "@/services";
import {
  ACCRUAL_FREQUENCIES,
  LEAVE_POLICIES_QUERY_MODULE,
  LEAVE_POLICY_ERROR_FIELDS,
  LEAVE_POLICY_NAME_MAX,
  POLICY_STAFF_TYPES,
} from "@/services/modules/leave-policies/leave-policies-constant";
import {
  buildLeavePolicyInput,
  leavePolicyToFormValues,
} from "@/services/modules/leave-policies/leave-policies-helper";
import {
  createLeavePolicyFormSchema,
  type LeavePolicyFormValues,
} from "@/services/modules/leave-policies/leave-policies.schema";
import { HrChainField } from "@/features/hr/config/chain-editor/hr-chain-field";
import { staffLeaveTypes } from "@/features/hr/config/shared/staff-leave-types";
import { ApplicabilityField } from "./applicability-field";

export interface LeavePolicyFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The policy to edit; omitted to add one. */
  record?: LeavePolicyRecord;
}

/**
 * Adds a leave policy, or edits one: its quota, who it applies to, and its approval chain (the
 * school's default unless the policy sets its own). A policy overlapping another of its type for
 * the same people is the server's 422, shown above the fields.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function LeavePolicyFormDialog({ open, onOpenChange, record }: LeavePolicyFormDialogProps) {
  const t = useTranslations("hr");
  const tCommon = useTranslations("common");
  const tChain = useTranslations("approvalChain");
  const invalidate = useInvalidateModule(LEAVE_POLICIES_QUERY_MODULE);

  const types = useLeaveTypeCatalogue();
  const campuses = useCampuses();
  const departments = useDepartments();
  const designations = useDesignations();

  const schema = useMemo(
    () =>
      createLeavePolicyFormSchema({
        required: t("config.required"),
        halfDays: t("config.halfDays"),
        wholeNumber: t("config.wholeNumber"),
        endBeforeStart: t("leavePolicies.form.endBeforeStart"),
        chain: tChain("invalid"),
      }),
    [t, tChain],
  );
  const form = useForm<LeavePolicyFormValues>({
    resolver: zodResolver(schema),
    defaultValues: leavePolicyToFormValues(record, todayIsoDate()),
  });
  const useDefaultChain = useWatch({ control: form.control, name: "use_default_chain" });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: LeavePolicyFormValues) =>
      record
        ? Services.leavePolicies.updateLeavePolicy(record.id, buildLeavePolicyInput(values))
        : Services.leavePolicies.createLeavePolicy(buildLeavePolicyInput(values)),
    knownFields: LEAVE_POLICY_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("leavePolicies.saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  const typeOptions = staffLeaveTypes(types.data).map(({ id, name }) => ({ id, name }));
  const accrualOptions = ACCRUAL_FREQUENCIES.map((value) => ({
    id: value,
    name: t(`leavePolicies.accrual.${value}`),
  }));
  const staffTypeOptions = POLICY_STAFF_TYPES.map((value) => ({
    id: value,
    name: t(`leavePolicies.staffTypes.${value}`),
  }));

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={record ? t("leavePolicies.form.editTitle") : t("leavePolicies.form.createTitle")}
      description={t("leavePolicies.form.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="name"
          label={t("leavePolicies.fields.name")}
          maxLength={LEAVE_POLICY_NAME_MAX}
        />
        <FormSelectField
          form={form}
          name="leave_type_id"
          label={t("config.leaveType")}
          placeholder={t("config.leaveType")}
          options={typeOptions}
        />
        <FormTextField
          form={form}
          name="annual_quota_days"
          label={t("leavePolicies.fields.annualQuotaDays")}
          inputMode="decimal"
        />
        <FormSelectField
          form={form}
          name="accrual_frequency"
          label={t("leavePolicies.fields.accrualFrequency")}
          placeholder={t("leavePolicies.fields.accrualFrequency")}
          options={accrualOptions}
        />
        <FormTextField
          form={form}
          name="carry_forward_max_days"
          label={t("leavePolicies.fields.carryForwardMaxDays")}
          inputMode="decimal"
        />
        <FormTextField
          form={form}
          name="min_notice_days"
          label={t("leavePolicies.fields.minNoticeDays")}
          inputMode="numeric"
        />
        <FormTextField
          form={form}
          name="effective_from"
          type="date"
          label={t("leavePolicies.fields.effectiveFrom")}
        />
        <FormTextField
          form={form}
          name="effective_to"
          type="date"
          label={t("leavePolicies.fields.effectiveTo")}
          description={t("leavePolicies.form.effectiveToHint")}
        />
      </div>
      <fieldset className="space-y-4">
        <legend className="text-sm font-medium">{t("leavePolicies.applicability.title")}</legend>
        <p className="text-sm text-muted-foreground">{t("leavePolicies.applicability.hint")}</p>
        <ApplicabilityField
          form={form}
          name="campus_ids"
          label={t("leavePolicies.applicability.campuses")}
          options={campuses.data}
          loadFailed={campuses.isError}
        />
        <ApplicabilityField
          form={form}
          name="department_ids"
          label={t("leavePolicies.applicability.departments")}
          options={departments.data}
          loadFailed={departments.isError}
        />
        <ApplicabilityField
          form={form}
          name="designation_ids"
          label={t("leavePolicies.applicability.designations")}
          options={designations.data}
          loadFailed={designations.isError}
        />
        <ApplicabilityField
          form={form}
          name="staff_types"
          label={t("leavePolicies.applicability.staffTypes")}
          options={staffTypeOptions}
        />
      </fieldset>
      <FormSwitchField
        form={form}
        name="use_default_chain"
        label={t("leavePolicies.fields.useDefaultChain")}
        description={t("leavePolicies.form.useDefaultChainHint")}
      />
      {!useDefaultChain && (
        <HrChainField form={form} name="approval_chain" label={t("leavePolicies.fields.chain")} />
      )}
      <FormSwitchField form={form} name="is_active" label={t("config.isActive")} />
    </FormDialogLayout>
  );
}
