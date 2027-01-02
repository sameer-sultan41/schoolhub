"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type ExpensePaymentMethod, type ExpenseRecord } from "@/services";
import { EXPENSES_QUERY_MODULE } from "@/services/modules/expenses/expenses-constant";
import { ExpenseApprovalMethod } from "./expense-approval-method";
import { useInvalidatePostedSpend } from "./use-invalidate-posted-spend";

export type ExpenseConfirmAction = "submit" | "approve" | "reject" | "markPaid";

export interface ExpenseActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expense: ExpenseRecord;
  action: ExpenseConfirmAction;
}

const CALL: Record<
  ExpenseConfirmAction,
  (id: string, method?: ExpensePaymentMethod) => Promise<unknown>
> = {
  submit: (id) => Services.expenses.submitExpense(id),
  approve: (id, method) => Services.expenses.approveExpense(id, method),
  reject: (id) => Services.expenses.rejectExpense(id),
  markPaid: (id) => Services.expenses.markExpensePaid(id),
};

/**
 * Confirms one expense transition (Submit, Approve, Reject, Mark paid). The server's refusal
 * (the submitter approving their own expense, an expense that already moved on) shows inline
 * and the dialog stays open; the tab's list reloads on success. Approving an expense that has no
 * payment method waits for one, because it decides which account the money comes from.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open starts with
 * no stale error.
 */
export function ExpenseActionDialog({
  open,
  onOpenChange,
  expense,
  action,
}: ExpenseActionDialogProps) {
  const t = useTranslations("fees");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(EXPENSES_QUERY_MODULE);
  const invalidatePostedSpend = useInvalidatePostedSpend();
  const [method, setMethod] = useState<ExpensePaymentMethod>();
  const values = { number: expense.expense_no };
  const isMethodMissing = action === "approve" && !expense.payment_method && method === undefined;

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => CALL[action](expense.id, method),
    onSuccess: () => {
      invalidate();
      // Approval is what posts to the ledger.
      if (action === "approve") invalidatePostedSpend();
      toast.success(t(`expenses.expenses.${action}.done`, values));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`expenses.expenses.${action}.title`, values)}
      description={t(`expenses.expenses.${action}.description`, values)}
      confirmLabel={t(`expenses.expenses.actions.${action}`)}
      variant={action === "reject" ? "destructive" : undefined}
      isPending={isPending}
      isConfirmDisabled={isMethodMissing}
      error={error ?? undefined}
      onConfirm={confirm}
    >
      {(action === "approve" || action === "reject") && (
        // The list cuts the description, and a supplier's bill above the received goods gives its reason in it.
        <p className="max-h-60 overflow-y-auto text-sm break-words whitespace-pre-wrap">
          {expense.description}
        </p>
      )}
      {action === "approve" && (
        <ExpenseApprovalMethod
          recorded={expense.payment_method}
          value={method}
          onChange={setMethod}
          disabled={isPending}
        />
      )}
    </ResponsiveAlertDialog>
  );
}
