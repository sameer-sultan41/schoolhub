"use client";

import { useEffect, useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useLocale, useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { FormTextField } from "@/components/form-text-field";
import { useDefaultDate } from "@/features/inventory/shared/use-default-date";
import { useRefusedVersion } from "@/features/inventory/shared/use-refused-version";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useSchoolToday } from "@/hooks/use-school-today";
import { formatDecimal } from "@/lib/format-decimal";
import { Services, type PurchaseOrderRecord } from "@/services";
import {
  DELIVERY_NOTE_NO_MAX,
  RECEIPT_ASSETS_MAX,
} from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import {
  buildReceiveInput,
  isOrderActionAllowed,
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
import { canSendDelivery, receiveNote, ReceiveOutcomeNote } from "./receive-outcome-note";
import type { ReceiveOutcome } from "./use-receive-outcome";

export interface ReceiveOrderDialogProps {
  /** The live order: a delivery recorded elsewhere lowers what an untouched form offers. */
  order: PurchaseOrderRecord;
  /** From `useReceiveOutcome`, held by the page: it outlives this dialog. */
  outcome: ReceiveOutcome;
  onOpenChange: (open: boolean) => void;
}

/**
 * Records a delivery, each line starting at what is still owed.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open is one intent
 * with its own idempotency key.
 *
 * The form holds the version of the order its quantities come from, and sends it: a delivery typed
 * over an outdated order is refused, keeps its quantities and waits for the user to check them.
 */
export function ReceiveOrderDialog({ order, outcome, onOpenChange }: ReceiveOrderDialogProps) {
  const t = useTranslations("inventory");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const today = useSchoolToday();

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
          overRemaining: ({ line_id, remaining }) => {
            const unit = order.lines.find((line) => line.id === line_id)?.unit;
            const quantity = formatDecimal(locale, remaining);
            return t("purchaseOrders.receive.overRemaining", {
              quantity: unit ? `${quantity} ${unit}` : quantity,
            });
          },
          nothingReceived: t("purchaseOrders.receive.nothingReceived"),
          tooManyAssets: t("purchaseOrders.receive.tooManyAssets", { max: RECEIPT_ASSETS_MAX }),
        },
        { today, orderDate: order.order_date },
      ),
    [t, locale, today, order.order_date, order.lines],
  );
  const form = useForm<ReceiveFormValues>({
    resolver: zodResolver(schema),
    defaultValues: orderToReceiveValues(order),
  });
  const { getValues, reset, setValue, trigger } = form;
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
  const [isRetry, setIsRetry] = useState(false);
  const [recordedAtOpen] = useState(outcome.recordedCount);
  const { refused, noteFailure } = useRefusedVersion();
  // This page's own earlier delivery came in late, and the form says so before anything was sent.
  const isOutdated = !isUntouched && outcome.recordedCount !== recordedAtOpen;
  // It covers that one read, not what others record after it.
  const isToldOfVersion = isOutdated && !wasTried && order.updated_at === outcome.recordedVersion;
  // Any other change must be refused by the server first.
  useEffect(() => {
    const version = getValues("updated_at");
    if (order.updated_at === version || (version !== refused && !isToldOfVersion)) return;
    setValue("updated_at", order.updated_at);
    for (const [index, row] of getValues("lines").entries()) {
      const line = order.lines.find((candidate) => candidate.id === row.line_id);
      if (line) setValue(`lines.${index}.remaining`, remainingQuantity(line));
    }
    void trigger("lines");
  }, [order, refused, isToldOfVersion, getValues, setValue, trigger]);
  useEffect(() => {
    const subscription = form.watch(() => {
      setIsRetry(false);
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [form]);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: async (values: ReceiveFormValues) => {
      const key = idempotencyKey.current();
      setIsRetry(true);
      outcome.markSent(key);
      try {
        return await Services.purchaseOrders.receivePurchaseOrder(
          order.id,
          buildReceiveInput(values),
          key,
        );
      } catch (error) {
        noteFailure(error, values.updated_at);
        throw withReceiveLineErrors(error, values);
      }
    },
    knownFields: () => receiveErrorFields(getValues()),
    onSuccess: () => {
      idempotencyKey.clear();
      outcome.markRecorded();
      toast.success(t("purchaseOrders.receive.done", { number: order.po_no }));
    },
    close: () => {
      onOpenChange(false);
    },
    onError: outcome.markFailed,
    fallbackMessage: tCommon("submitFailed"),
    networkMode: "always",
  });

  function handleOpenChange(open: boolean) {
    // The next open is a new intent with a new key, so it must start from what is owed now.
    if (!open && wasTried) void outcome.readOrder();
    onOpenChange(open);
  }

  const lineOf = (row: ReceiveFormValues["lines"][number]) =>
    order.lines.find((line) => line.id === row.line_id);
  const hasMoved = rows.some((row) => {
    const line = lineOf(row);
    return line !== undefined && remainingQuantity(line) !== row.remaining;
  });
  const note = receiveNote(outcome, {
    isRetry: isRetry && outcome.canRetry,
    isPending,
    hasMoved,
    isOutdated,
    isChanged: refused !== null,
    isReceivable: isOrderActionAllowed("receive", order.status),
  });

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
      submitDisabled={!canSendDelivery(note)}
    >
      {note && (
        <ReceiveOutcomeNote
          note={note}
          onCheck={() => {
            void outcome.readOrder();
          }}
        />
      )}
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
        const line = lineOf(row);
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
