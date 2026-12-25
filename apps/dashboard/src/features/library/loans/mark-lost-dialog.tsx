"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { conflictMessage } from "@/features/library/shared/conflict-message";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services } from "@/services";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import type { LoanDialogProps } from "./renew-loan-dialog";

/** Ends a loan whose book is gone. Mounted by the caller only while open. */
export function MarkLostDialog({ loan, onOpenChange }: LoanDialogProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.bookIssues.markLoanLost(loan.id),
    onSuccess: () => {
      invalidate();
      toast.success(t("loans.lost.done"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t("loans.lost.title", { title: loan.book_title })}
      description={t(
        loan.student_id === null ? "loans.lost.staffDescription" : "loans.lost.studentDescription",
      )}
      confirmLabel={t("loans.actions.markLost")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
