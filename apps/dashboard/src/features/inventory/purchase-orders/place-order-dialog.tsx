"use client";

import { useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useDefaultDate } from "@/features/inventory/shared/use-default-date";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useSchoolToday } from "@/hooks/use-school-today";
import { Services, type PurchaseOrderRecord } from "@/services";
import {
  createPlaceOrderFormSchema,
  type PlaceOrderFormValues,
} from "@/services/modules/inventory/purchase-orders/purchase-orders.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

const DATE_FIELDS = ["order_date"] as const;

export interface PlaceOrderDialogProps {
  order: PurchaseOrderRecord;
  onOpenChange: (open: boolean) => void;
}

/**
 * Marks an approved order as sent to its supplier: today, or an earlier day for a purchase entered
 * late. Deliveries cannot be dated before that day.
 *
 * Mounting contract: mounted only while open, so every open is a fresh form.
 */
export function PlaceOrderDialog({ order, onOpenChange }: PlaceOrderDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const today = useSchoolToday();
  const number = order.po_no;

  const schema = useMemo(
    () =>
      createPlaceOrderFormSchema(
        { dateInvalid: t("form.dateInvalid"), future: t("form.future") },
        today,
      ),
    [t, today],
  );
  const form = useForm<PlaceOrderFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { order_date: "" },
  });
  useDefaultDate(form, "order_date", today);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: ({ order_date }: PlaceOrderFormValues) =>
      Services.purchaseOrders.placePurchaseOrder(order.id, { order_date: order_date || null }),
    knownFields: DATE_FIELDS,
    onSuccess: () => {
      invalidateInventory();
      toast.success(t("purchaseOrders.order.done", { number }));
    },
    close: () => {
      onOpenChange(false);
    },
    // The step may have been taken, or refused for a status this page does not show yet.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open
      onOpenChange={onOpenChange}
      title={t("purchaseOrders.order.title", { number })}
      description={t("purchaseOrders.order.intro")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("purchaseOrders.order.submit")}
    >
      <FormTextField
        form={form}
        name="order_date"
        type="date"
        label={t("purchaseOrders.order.date")}
        description={t("purchaseOrders.order.dateHint")}
      />
    </FormDialogLayout>
  );
}
