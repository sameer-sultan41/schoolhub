"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { FieldValues, UseFormReturn } from "react-hook-form";

import { LedgerFormLayout } from "@/features/inventory/shared/ledger-form-layout";
import type { LedgerSubmit } from "@/features/inventory/shared/use-ledger-submit";
import { useQuantity } from "@/features/inventory/shared/use-quantity";
import type { StockItemRecord } from "@/services";
import { StaleItemNotice } from "./stale-item-notice";
import { useBalanceCheck } from "./use-balance-check";

export interface StockMoveLayoutProps<TValues extends FieldValues> {
  item: StockItemRecord;
  form: UseFormReturn<TValues>;
  submit: LedgerSubmit;
  isUnknown: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  submitLabel: string;
  submitDisabled?: boolean;
  children: ReactNode;
}

/** The dialog around an issue, a return or a transfer. It reads the balance as it opens, and sends
 * nothing until that read is in. */
export function StockMoveLayout<TValues extends FieldValues>({
  item,
  isUnknown,
  submitDisabled = false,
  children,
  ...props
}: StockMoveLayoutProps<TValues>) {
  const t = useTranslations("inventory.stock");
  const tCommon = useTranslations("common");
  const quantity = useQuantity();
  const { query, isChecking, isChecked } = useBalanceCheck(item.id);

  return (
    <LedgerFormLayout
      {...props}
      isUnknown={isUnknown}
      description={
        isChecking
          ? t("move.checking")
          : t("move.inStock", { quantity: quantity(item.current_quantity, item.unit) })
      }
      submittingLabel={tCommon("saving")}
      submitDisabled={submitDisabled || !isChecked}
    >
      {!isUnknown && <StaleItemNotice query={query} />}
      {children}
    </LedgerFormLayout>
  );
}
