"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import {
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@schoolhub/ui";

import { EXPENSE_METHOD_LABEL_KEY } from "@/features/fees/shared/expense-labels";
import { enumLabel } from "@/lib/enum-label";
import type { ExpensePaymentMethod, ExpenseRecord } from "@/services";
import { EXPENSE_PAYMENT_METHODS } from "@/services/modules/expenses/expenses-constant";

export interface ExpenseApprovalMethodProps {
  /** The method the expense already has: shown, and not changed here. */
  recorded: ExpenseRecord["payment_method"];
  value: ExpensePaymentMethod | undefined;
  onChange: (method: ExpensePaymentMethod) => void;
  disabled: boolean;
}

/** How an expense is paid, for the approver to check, or to choose when it came without one. */
export function ExpenseApprovalMethod({
  recorded,
  value,
  onChange,
  disabled,
}: ExpenseApprovalMethodProps) {
  const t = useTranslations("fees");
  const id = useId();
  const hintId = `${id}-hint`;

  if (recorded) {
    return (
      <p className="text-sm">
        {t("expenses.expenses.approve.paidBy", {
          method: enumLabel<string>(t, EXPENSE_METHOD_LABEL_KEY, recorded),
        })}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{t("expenses.expenses.approve.method")}</Label>
      <Select
        value={value ?? ""}
        onValueChange={(selected) => {
          const method = EXPENSE_PAYMENT_METHODS.find((option) => option === selected);
          if (method) onChange(method);
        }}
        disabled={disabled}
        required
      >
        <SelectTrigger id={id} aria-describedby={hintId}>
          <SelectValue placeholder={t("expenses.expenses.approve.chooseMethod")} />
        </SelectTrigger>
        <SelectContent>
          {EXPENSE_PAYMENT_METHODS.map((method) => (
            <SelectItem key={method} value={method}>
              {enumLabel(t, EXPENSE_METHOD_LABEL_KEY, method)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p id={hintId} className="text-sm text-muted-foreground">
        {t("expenses.expenses.approve.methodHint")}
      </p>
    </div>
  );
}
