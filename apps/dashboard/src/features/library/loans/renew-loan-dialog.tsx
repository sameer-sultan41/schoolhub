"use client";

import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { conflictMessage } from "@/features/library/shared/conflict-message";
import { useAttemptKey } from "@/features/library/shared/use-attempt-key";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { formatDate } from "@/lib/helpers";
import { Services, type BookIssueRecord } from "@/services";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

export interface LoanDialogProps {
  loan: BookIssueRecord;
  onOpenChange: (open: boolean) => void;
}

/** Renews one loan for another full period. The server refuses one past the school's limit, or
 * already overdue; its reason shows inline. Mounted by the caller only while open. */
export function RenewLoanDialog({ loan, onOpenChange }: LoanDialogProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  const send = useAttemptKey();

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => send(loan.id, (key) => Services.bookIssues.renewLoan(loan.id, key)),
    onSuccess: (renewed) => {
      invalidate();
      toast.success(t("loans.renew.done", { due: formatDate(renewed.due_on, locale) }));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t("loans.renew.title", { title: loan.book_title })}
      description={t("loans.renew.description", { due: formatDate(loan.due_on, locale) })}
      confirmLabel={t("loans.actions.renew")}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
