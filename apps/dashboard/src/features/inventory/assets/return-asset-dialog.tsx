"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { ASSET_CONDITION_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { useDefaultDate } from "@/features/inventory/shared/use-default-date";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useSchoolToday } from "@/hooks/use-school-today";
import { enumLabel } from "@/lib/enum-label";
import { Services, type AssetAssignmentRecord } from "@/services";
import {
  RETURN_CONDITIONS,
  RETURN_ERROR_FIELDS,
} from "@/services/modules/inventory/asset-assignments/asset-assignments-constant";
import { buildReturnInput } from "@/services/modules/inventory/asset-assignments/asset-assignments-helper";
import {
  createReturnFormSchema,
  type ReturnFormValues,
} from "@/services/modules/inventory/asset-assignments/asset-assignments.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

export interface ReturnAssetDialogProps {
  assignment: AssetAssignmentRecord;
  onOpenChange: (open: boolean) => void;
}

/**
 * Takes an asset back, with the date and the condition it came back in.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function ReturnAssetDialog({ assignment, onOpenChange }: ReturnAssetDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const today = useSchoolToday();

  const schema = useMemo(
    () =>
      createReturnFormSchema(
        {
          required: tCommon("requiredField"),
          dateInvalid: t("form.dateInvalid"),
          future: t("form.future"),
        },
        today,
      ),
    [t, tCommon, today],
  );
  const form = useForm<ReturnFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { returned_on: today ?? "", condition: "" },
  });
  useDefaultDate(form, "returned_on", today);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: ReturnFormValues) =>
      Services.assetAssignments.returnAsset(assignment.id, buildReturnInput(values)),
    knownFields: RETURN_ERROR_FIELDS,
    onSuccess: () => {
      invalidateInventory();
      toast.success(t("assets.return.done", { tag: assignment.asset_tag }));
    },
    close: () => {
      onOpenChange(false);
    },
    // The asset may have moved on since it was read, so what is offered for it is read again.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("assets.return.title", { tag: assignment.asset_tag })}
      description={t("assets.return.intro", { holder: assignment.holder_name })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("assets.return.submit")}
    >
      <FormTextField
        form={form}
        name="returned_on"
        type="date"
        label={t("assets.return.returnedOn")}
      />
      <FormSelectField
        form={form}
        name="condition"
        label={t("assets.return.condition")}
        placeholder={t("assets.return.chooseCondition")}
        options={RETURN_CONDITIONS.map((condition) => ({
          id: condition,
          name: enumLabel(t, ASSET_CONDITION_LABEL_KEY, condition),
        }))}
      />
    </FormDialogLayout>
  );
}
