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
import { Services, type StockItemRecord } from "@/services";
import { OPENING_COST_ERROR_FIELDS } from "@/services/modules/inventory/stock-items/stock-items-constant";
import {
  createOpeningCostSchema,
  type OpeningCostFormValues,
} from "@/services/modules/inventory/stock-items/stock-items.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

export interface OpeningCostDialogProps {
  item: StockItemRecord;
  onOpenChange: (open: boolean) => void;
}

/** Corrects what the opening stock cost. Mounted only while open, so every open is a fresh form. */
export function OpeningCostDialog({ item, onOpenChange }: OpeningCostDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createOpeningCostSchema({
        required: tCommon("requiredField"),
        amountInvalid: t("form.amountInvalid"),
      }),
    [t, tCommon],
  );
  const form = useForm<OpeningCostFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { unit_cost: item.unit_cost ?? "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: ({ unit_cost: unitCost }: OpeningCostFormValues) =>
      Services.stockItems.correctOpeningCost(item.id, unitCost),
    knownFields: OPENING_COST_ERROR_FIELDS,
    onSuccess: () => {
      invalidateInventory();
      toast.success(t("stock.openingCost.done"));
    },
    close: () => {
      onOpenChange(false);
    },
    // Stock may have moved since the page was read, which ends the correction.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("stock.openingCost.title", { name: item.name })}
      description={t("stock.openingCost.description")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={!form.formState.isDirty}
    >
      <FormTextField
        form={form}
        name="unit_cost"
        label={t("stock.form.openingUnitCost")}
        inputMode="decimal"
      />
    </FormDialogLayout>
  );
}
