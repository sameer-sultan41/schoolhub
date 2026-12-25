"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { isOutcomeUnknown } from "@/features/inventory/shared/outcome-unknown";
import { useGuardedList } from "@/features/inventory/shared/use-guarded-list";
import { useExpenseCategories } from "@/features/inventory/shared/use-expense-categories";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type PurchaseOrderRecord } from "@/services";
import { ASSET_LINE_QUANTITY_MAX } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import {
  buildOrderInput,
  buildOrderUpdateInput,
  defaultOrderFormValues,
  hasSameLines,
  orderErrorFields,
  orderToFormValues,
  withLineTotalErrors,
  withSavedLines,
} from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import {
  createPurchaseOrderFormSchema,
  type PurchaseOrderFormValues,
} from "@/services/modules/inventory/purchase-orders/purchase-orders.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { OrderFormFields } from "./order-form-fields";

export interface OrderFormDialogProps {
  onOpenChange: (open: boolean) => void;
  /** The live draft to edit; omitted to write a new one. */
  record?: PurchaseOrderRecord;
  /** Not called once the dialog was closed: it may lead away from what the user does since. */
  onSaved?: (order: PurchaseOrderRecord) => void;
}

/**
 * Writes a draft order, or edits one and sends only what was changed here. A refetch while it is
 * open updates an untouched form and leaves a touched one alone. When it brings other lines or
 * another campus to a touched form, Save waits until those are loaded.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is a fresh form.
 */
export function OrderFormDialog({ onOpenChange, record, onSaved }: OrderFormDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const finance = useExpenseCategories();

  const schema = useMemo(
    () =>
      createPurchaseOrderFormSchema({
        required: tCommon("requiredField"),
        tooLong: t("form.tooLong"),
        amountInvalid: t("form.amountInvalid"),
        dateInvalid: t("form.dateInvalid"),
        quantityInvalid: t("purchaseOrders.form.quantityInvalid"),
        assetQuantityInvalid: t("purchaseOrders.form.assetQuantityInvalid", {
          max: ASSET_LINE_QUANTITY_MAX,
        }),
        listedTwice: t("purchaseOrders.form.listedTwice"),
      }),
    [t, tCommon],
  );
  const form = useForm<PurchaseOrderFormValues>({
    resolver: zodResolver(schema),
    defaultValues: record ? orderToFormValues(record) : defaultOrderFormValues(),
  });
  const { loadSavedList } = useGuardedList({
    form,
    record,
    toValues: orderToFormValues,
    listFields: ["campus_id", "lines"],
    hasSameList: hasSameLines,
    withSavedList: withSavedLines,
  });
  const { isDirty, defaultValues } = form.formState;

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: PurchaseOrderFormValues) => {
      try {
        return await (record
          ? Services.purchaseOrders.updatePurchaseOrder(
              record.id,
              // Against what the form started from, so another user's edit of another field is not
              // undone. `lines` goes out whole: `loadSavedList` guards it.
              buildOrderUpdateInput(values, defaultValues as PurchaseOrderFormValues),
            )
          : Services.purchaseOrders.createPurchaseOrder(buildOrderInput(values)));
      } catch (error) {
        throw withLineTotalErrors(error);
      }
    },
    // Read at error time: a line can be added or removed between submit and the response. The
    // category has no input for a viewer who cannot read finance's list.
    knownFields: () => [
      ...orderErrorFields(form.getValues("lines")),
      ...(finance.query.data ? ["expense_category_id"] : []),
    ],
    onSuccess: (saved) => {
      invalidateInventory();
      toast.success(t("purchaseOrders.saved", { number: saved.po_no }));
    },
    close: (saved) => {
      onOpenChange(false);
      onSaved?.(saved);
    },
    // The API has no idempotency key for a draft, so a second Save could write a second order.
    describeError: (error) =>
      !record && isOutcomeUnknown(error) ? t("purchaseOrders.form.outcomeUnknown") : undefined,
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={
        record
          ? t("purchaseOrders.form.editTitle", { number: record.po_no })
          : t("purchaseOrders.form.createTitle")
      }
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitDisabled={record !== undefined && (!isDirty || loadSavedList !== undefined)}
    >
      <OrderFormFields form={form} record={record} onLoadSavedLines={loadSavedList} />
    </FormDialogLayout>
  );
}
