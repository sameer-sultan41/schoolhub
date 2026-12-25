"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { isOutcomeUnknown } from "@/features/inventory/shared/outcome-unknown";
import { useFreshForm } from "@/features/inventory/shared/use-fresh-form";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { hasPermission } from "@/lib/permissions";
import { Services, type StockItemRecord } from "@/services";
import {
  STOCK_ITEM_CREATE_ERROR_FIELDS,
  STOCK_ITEM_ERROR_FIELDS,
} from "@/services/modules/inventory/stock-items/stock-items-constant";
import {
  buildStockItemInput,
  buildStockItemUpdateInput,
  defaultStockItemFormValues,
  recordToStockItemFormValues,
} from "@/services/modules/inventory/stock-items/stock-items-helper";
import {
  createStockItemFormSchema,
  type StockItemFormValues,
} from "@/services/modules/inventory/stock-items/stock-items.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { StockItemFormFields } from "./stock-item-form-fields";

export interface StockItemFormDialogProps {
  onOpenChange: (open: boolean) => void;
  /** The live item to edit; omitted to add one. */
  record?: StockItemRecord;
}

/**
 * Adds a stock item, with its opening stock, or edits one and sends only what was changed here. A
 * refetch while it is open updates an untouched form and leaves a touched one alone.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function StockItemFormDialog({ onOpenChange, record }: StockItemFormDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const { data: user } = useCurrentUser();
  const isNew = record === undefined;
  // Adding an item carries no `Idempotency-Key`, so saving again after a lost answer may add another.
  const [mayExist, setMayExist] = useState(false);

  const schema = useMemo(
    () =>
      createStockItemFormSchema({
        required: tCommon("requiredField"),
        tooLong: t("form.tooLong"),
        quantityInvalid: t("stock.form.quantityInvalid"),
        amountInvalid: t("form.amountInvalid"),
        costWithoutQuantity: t("stock.form.costWithoutQuantity"),
      }),
    [t, tCommon],
  );
  const form = useForm<StockItemFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record ? recordToStockItemFormValues(record) : defaultStockItemFormValues(),
  });
  useFreshForm({ form, record, toValues: recordToStockItemFormValues });
  const { isDirty, defaultValues } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: StockItemFormValues) =>
      record
        ? Services.stockItems.updateStockItem(
            record.id,
            // Against what the form started from, so another user's edit since is not undone.
            buildStockItemUpdateInput(values, {
              ...recordToStockItemFormValues(record),
              ...defaultValues,
            }),
          )
        : Services.stockItems.createStockItem(buildStockItemInput(values)),
    knownFields: isNew ? STOCK_ITEM_CREATE_ERROR_FIELDS : STOCK_ITEM_ERROR_FIELDS,
    onSuccess: (saved) => {
      invalidateInventory();
      toast.success(t("stock.saved", { name: saved.name }));
    },
    close: () => {
      onOpenChange(false);
    },
    onError: (error) => {
      // The write may be stored although its answer was lost.
      invalidateInventory();
      if (isNew && isOutcomeUnknown(error)) setMayExist(true);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t(isNew ? "stock.form.createTitle" : "stock.form.editTitle")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      // A new item needs a campus, which a viewer without the campus list cannot choose.
      submitDisabled={isNew ? !hasPermission(user, "school.campus.view") : !isDirty}
    >
      {mayExist && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{t("stock.form.outcomeUnknown")}</AlertDescription>
        </Alert>
      )}
      <StockItemFormFields form={form} record={record} />
    </FormDialogLayout>
  );
}
