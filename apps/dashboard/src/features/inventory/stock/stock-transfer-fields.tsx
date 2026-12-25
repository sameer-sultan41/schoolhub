"use client";

import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { FormControl, FormField, FormItem, FormLabel, FormMessage, Textarea } from "@schoolhub/ui";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import { STOCK_TRANSFER_REASON_MAX } from "@/services/modules/inventory/stock-movements/stock-movements-constant";
import type { StockTransferFormValues } from "@/services/modules/inventory/stock-movements/stock-movements.schema";

export interface StockTransferFieldsProps {
  form: UseFormReturn<StockTransferFormValues>;
  options: readonly { id: string; name: string }[];
  /** Shows what was sent, and takes no change. */
  isLocked: boolean;
}

/** Where the stock goes, how much of it and why. */
export function StockTransferFields({ form, options, isLocked }: StockTransferFieldsProps) {
  const t = useTranslations("inventory.stock");

  return (
    <>
      <FormSelectField
        form={form}
        name="to_item_id"
        label={t("transfer.target")}
        placeholder={t("transfer.chooseTarget")}
        options={options}
        disabled={isLocked}
        description={t("transfer.targetHint")}
      />
      <FormTextField
        form={form}
        name="quantity"
        label={t("move.quantity")}
        inputMode="decimal"
        readOnly={isLocked}
      />
      <FormField
        control={form.control}
        name="reason"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("transfer.reason")}</FormLabel>
            <FormControl>
              <Textarea
                rows={2}
                maxLength={STOCK_TRANSFER_REASON_MAX}
                readOnly={isLocked}
                {...field}
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </>
  );
}
