"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSwitchField } from "@/components/form-switch-field";
import { FormTextField } from "@/components/form-text-field";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { Services, type DesignationRecord } from "@/services";
import {
  DESIGNATION_CODE_MAX,
  DESIGNATION_DESCRIPTION_MAX,
  DESIGNATION_ERROR_FIELDS,
  DESIGNATION_LEVEL_MAX,
  DESIGNATION_NAME_MAX,
} from "@/services/modules/designations/designations-constant";
import {
  buildDesignationChanges,
  buildDesignationInput,
  designationToFormValues,
} from "@/services/modules/designations/designations-helper";
import {
  createDesignationFormSchema,
  type DesignationFormValues,
} from "@/services/modules/designations/designations.schema";
import { useInvalidateDesignations } from "./use-invalidate-designations";

export interface DesignationFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The designation to edit; omitted to add one. */
  record?: DesignationRecord;
}

/**
 * Adds a designation, or edits one.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh
 * form.
 */
export function DesignationFormDialog({ open, onOpenChange, record }: DesignationFormDialogProps) {
  const t = useTranslations("school");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateDesignations();

  const schema = useMemo(
    () =>
      createDesignationFormSchema({
        required: tCommon("requiredField"),
        levelInvalid: t("designations.form.levelInvalid", { max: DESIGNATION_LEVEL_MAX }),
      }),
    [t, tCommon],
  );
  const form = useForm<DesignationFormValues>({
    resolver: zodResolver(schema),
    defaultValues: designationToFormValues(record),
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: DesignationFormValues) =>
      record
        ? Services.designations.updateDesignation(
            record.id,
            buildDesignationChanges(values, record),
          )
        : Services.designations.createDesignation(buildDesignationInput(values)),
    knownFields: DESIGNATION_ERROR_FIELDS,
    onSuccess: () => {
      invalidate();
      toast.success(t("designations.saved"));
    },
    close: () => {
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={record ? t("designations.form.editTitle") : t("designations.form.createTitle")}
      description={t("designations.form.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
    >
      <FormTextField
        form={form}
        name="name"
        label={t("fields.name")}
        maxLength={DESIGNATION_NAME_MAX}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="code"
          label={t("fields.code")}
          maxLength={DESIGNATION_CODE_MAX}
        />
        <FormTextField
          form={form}
          name="level"
          label={t("designations.fields.level")}
          inputMode="numeric"
          description={t("designations.form.levelHint")}
        />
      </div>
      <FormTextField
        form={form}
        name="description"
        label={t("designations.fields.description")}
        maxLength={DESIGNATION_DESCRIPTION_MAX}
      />
      <FormSwitchField
        form={form}
        name="is_active"
        label={t("fields.isActive")}
        description={t("designations.form.isActiveHint")}
      />
    </FormDialogLayout>
  );
}
