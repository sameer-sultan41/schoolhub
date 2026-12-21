"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormSwitchField } from "@/components/form-switch-field";
import { FormTextField } from "@/components/form-text-field";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type LeaveTypeRecord } from "@/services";
import { LEAVE_TYPES_QUERY_MODULE } from "@/services/modules/leave-requests/leave-requests-constant";
import {
  LEAVE_APPLIES_TO,
  LEAVE_TYPE_CODE_MAX,
  LEAVE_TYPE_ERROR_FIELDS,
  LEAVE_TYPE_NAME_MAX,
} from "@/services/modules/leave-types/leave-types-constant";
import {
  buildLeaveTypeInput,
  leaveTypeToFormValues,
} from "@/services/modules/leave-types/leave-types-helper";
import {
  createLeaveTypeFormSchema,
  type LeaveTypeFormValues,
} from "@/services/modules/leave-types/leave-types.schema";

export interface LeaveTypeFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The type to edit; omitted to add one. */
  record?: LeaveTypeRecord;
}

/**
 * Adds a leave type, or edits one. A type that already has requests or policies keeps its
 * audience; the server's sentence shows under the field.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function LeaveTypeFormDialog({ open, onOpenChange, record }: LeaveTypeFormDialogProps) {
  const t = useTranslations("hr");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LEAVE_TYPES_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createLeaveTypeFormSchema({
        required: t("config.required"),
        wholeNumberInvalid: t("config.wholeNumber"),
      }),
    [t],
  );
  const form = useForm<LeaveTypeFormValues>({
    resolver: zodResolver(schema),
    defaultValues: leaveTypeToFormValues(record),
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: LeaveTypeFormValues) =>
      record
        ? Services.leaveTypes.updateLeaveType(record.id, buildLeaveTypeInput(values))
        : Services.leaveTypes.createLeaveType(buildLeaveTypeInput(values)),
    knownFields: LEAVE_TYPE_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("leaveTypes.saved"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  const audienceOptions = LEAVE_APPLIES_TO.map((value) => ({
    id: value,
    name: t(`leaveTypes.appliesTo.${value}`),
  }));

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={record ? t("leaveTypes.form.editTitle") : t("leaveTypes.form.createTitle")}
      description={t("leaveTypes.form.description")}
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
          label={t("leaveTypes.fields.name")}
          maxLength={LEAVE_TYPE_NAME_MAX}
        />
        <FormTextField
          form={form}
          name="code"
          label={t("leaveTypes.fields.code")}
          maxLength={LEAVE_TYPE_CODE_MAX}
        />
        <FormSelectField
          form={form}
          name="applies_to"
          label={t("leaveTypes.fields.appliesTo")}
          placeholder={t("leaveTypes.fields.appliesTo")}
          options={audienceOptions}
        />
        <FormTextField
          form={form}
          name="max_consecutive_days"
          label={t("leaveTypes.fields.maxConsecutiveDays")}
          inputMode="numeric"
          description={t("leaveTypes.form.maxConsecutiveHint")}
        />
      </div>
      <FormSwitchField form={form} name="is_paid" label={t("leaveTypes.fields.isPaid")} />
      <FormSwitchField
        form={form}
        name="requires_attachment"
        label={t("leaveTypes.fields.requiresAttachment")}
      />
      <FormSwitchField form={form} name="is_active" label={t("config.isActive")} />
    </FormDialogLayout>
  );
}
