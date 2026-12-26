"use client";

import { useTranslations } from "next-intl";
import type { FieldValues } from "react-hook-form";

import {
  ExpenseCategorySelect,
  type ExpenseCategorySelectProps,
} from "@/features/inventory/shared/expense-category-select";

export type FinanceCategoryFieldProps<TValues extends FieldValues> = Pick<
  ExpenseCategorySelectProps<TValues>,
  "form" | "name" | "savedId" | "disabled" | "hint"
>;

/** The finance category an order's bills are booked under, worded for orders and invoices. */
export function FinanceCategoryField<TValues extends FieldValues>(
  props: FinanceCategoryFieldProps<TValues>,
) {
  const t = useTranslations("inventory.purchaseOrders.category");
  return (
    <ExpenseCategorySelect
      {...props}
      label={t("label")}
      emptyLabel={t("none")}
      placeholder={t("none")}
      noAccess={t("noAccess")}
      financeOff={t("financeOff")}
    />
  );
}
