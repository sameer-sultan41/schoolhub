"use client";

import { useEffect, useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useDefaultDate } from "@/features/inventory/shared/use-default-date";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useSchoolToday } from "@/hooks/use-school-today";
import { formatDecimal } from "@/lib/format-decimal";
import { Services, type PurchaseOrderRecord } from "@/services";
import {
  DELIVERY_NOTE_NO_MAX,
  RECEIPT_ASSETS_MAX,
} from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import {
  buildReceiveInput,
  orderLineName,
  orderToReceiveValues,
  receiveErrorFields,
  remainingQuantity,
  withReceiveLineErrors,
} from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import {
  createReceiveFormSchema,
  type ReceiveFormValues,
} from "@/services/modules/inventory/purchase-orders/purchase-orders.schema";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

export interface ReceiveOrderDialogProps {
  /** The live order: a delivery recorded elsewhere lowers what an untouched form offers. */
  order: PurchaseOrderRecord;
  onOpenChange: (open: boolean) => void;
}

/**
 * Records a delivery, each line starting at what is still owed.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is one intent
 * with its own idempotency key.
 */
export function ReceiveOrderDialog({ order, onOpenChange }: ReceiveOrderDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const today = useSchoolToday();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);

  const schema = useMemo(
    () =>
      createReceiveFormSchema(
        {
          tooLong: t("form.tooLong"),
          dateInvalid: t("form.dateInvalid"),
          future: t("form.future"),
          beforeOrdered: t("purchaseOrders.receive.beforeOrdered"),
          quantityInvalid: t("purchaseOrders.receive.quantityInvalid"),
          assetQuantityInvalid: t("purchaseOrders.receive.assetQuantityInvalid"),
          overRemaining: t("purchaseOrders.receive.overRemaining"),
          nothingReceived: t("purchaseOrders.receive.nothingReceived"),
          tooManyAssets: t("purchaseOrders.receive.tooManyAssets", { max: RECEIPT_ASSETS_MAX }),
        },
        { today, orderDate: order.order_date },
      ),
    [t, today, order.order_date],
  );
  const form = useForm<ReceiveFormValues>({
    resolver: zodResolver(schema),
    defaultValues: orderToReceiveValues(order),
  });
  const { getValues, reset } = form;
  const { isDirty, isSubmitting, submitCount } = form.formState;
  // Never once a submit was tried: its outcome may be unknown, and a reset would drop its key,
  // so the retry would record the delivery twice.
  const wasTried = isSubmitting || submitCount > 0;
  const isUntouched = !isDirty && !wasTried;
  useEffect(() => {
    if (isUntouched) {
      reset({ ...orderToReceiveValues(order), received_on: getValues("received_on") });
    }
  }, [order, isUntouched, reset, getValues]);
  useDefaultDate(form, "received_on", today);
  const idempotencyKey = useIdempotencyKey(form);
  const rows = useWatch({ control: form.control, name: "lines" });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: ReceiveFormValues) => {
      try {
        return await Services.purchaseOrders.receivePurchaseOrder(
          order.id,
          buildReceiveInput(values),
          idempotencyKey.current(),
        );
      } catch (error) {
        throw withReceiveLineErrors(error, values);
      }
    },
    knownFields: () => receiveErrorFields(getValues()),
    onSuccess: () => {
      idempotencyKey.clear();
      invalidateInventory();
      toast.success(t("purchaseOrders.receive.done", { number: order.po_no }));
      onOpenChange(false);
    },
    // The delivery may have been recorded although the answer was lost.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  function handleOpenChange(open: boolean) {
    // The next open is a new intent with a new key, so it must start from what is owed now.
    if (!open && wasTried) invalidateInventory();
    onOpenChange(open);
  }

  return (
    <FormDialogLayout
      open
      onOpenChange={handleOpenChange}
      title={t("purchaseOrders.receive.title", { number: order.po_no })}
      description={t("purchaseOrders.receive.intro")}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={tCommon("saving")}
      submitLabel={t("purchaseOrders.receive.submit")}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormTextField
          form={form}
          name="received_on"
          type="date"
          label={t("purchaseOrders.receive.receivedOn")}
        />
        <FormTextField
          form={form}
          name="delivery_note_no"
          label={t("purchaseOrders.receive.deliveryNoteNo")}
          maxLength={DELIVERY_NOTE_NO_MAX}
        />
      </div>
      <h3 className="text-sm font-medium">{t("purchaseOrders.receive.lines")}</h3>
      {rows.map((row, index) => {
        const line = order.lines.find((item) => item.id === row.line_id);
        // The live figure, so a retry after a lost answer shows whether the delivery was recorded.
        const quantity = formatDecimal(locale, line ? remainingQuantity(line) : row.remaining);
        return (
          <FormTextField
            key={row.line_id}
            form={form}
            name={`lines.${index}.quantity`}
            label={line ? orderLineName(line) : ""}
            description={
              line?.unit
                ? t("purchaseOrders.receive.remainingUnit", { quantity, unit: line.unit })
                : t("purchaseOrders.receive.remaining", { quantity })
            }
            inputMode={row.item_type === "asset" ? "numeric" : "decimal"}
          />
        );
      })}
    </FormDialogLayout>
  );
}
