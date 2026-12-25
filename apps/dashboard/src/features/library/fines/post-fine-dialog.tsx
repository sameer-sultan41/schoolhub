"use client";

import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { refusalMessage } from "@/features/library/shared/refusal-message";
import { useAttemptKey } from "@/features/library/shared/use-attempt-key";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { formatMoney } from "@/lib/format-decimal";
import { Services, type StaffLibraryFineRecord } from "@/services";
import { FINANCE_REPORTS_QUERY_MODULE } from "@/services/modules/finance-reports/finance-reports-constant";
import { FINES_QUERY_MODULE } from "@/services/modules/fines/fines-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

export interface PostFineDialogProps {
  fine: StaffLibraryFineRecord;
  onOpenChange: (open: boolean) => void;
}

/** Sends one fine to Fees & Finance. The server refuses one with no amount, no fee head to go
 * under, or fees turned off; its reason shows inline. Mounted by the caller only while open. */
export function PostFineDialog({ fine, onOpenChange }: PostFineDialogProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const invalidateLibrary = useInvalidateModule(LIBRARY_QUERY_MODULE);
  const invalidateFees = useInvalidateModule(FINES_QUERY_MODULE);
  const invalidateStatement = useInvalidateModule(FINANCE_REPORTS_QUERY_MODULE);
  const send = useAttemptKey();

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => send(fine.id, (key) => Services.libraryFines.postFine(fine.id, key)),
    onSuccess: () => {
      invalidateLibrary();
      invalidateFees();
      invalidateStatement();
      toast.success(t("fines.post.done"));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: refusalMessage,
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t("fines.post.title", { name: fine.member_name })}
      description={t("fines.post.description", { amount: formatMoney(locale, fine.amount) })}
      confirmLabel={t("fines.actions.post")}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
