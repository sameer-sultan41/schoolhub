"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@schoolhub/ui";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { refusalMessage } from "@/features/library/shared/refusal-message";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { STOCK_AUDITS_RESOURCE } from "@/services/modules/library/stock-audits/stock-audits-constant";
import {
  buildStockAuditClose,
  countMarks,
} from "@/services/modules/library/stock-audits/stock-audits-helper";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { OutdatedMarksNote } from "./outdated-marks-note";
import type { CloseCheck } from "./use-close-check";
import type { MissingMarks } from "./use-missing-marks";

export interface CloseAuditDialogProps {
  auditId: string;
  missingMarks: MissingMarks;
  /** The read of the missing copies that this confirmation counts from. */
  check: CloseCheck;
  onClose: () => void;
  onCloseFocus: () => void;
}

/** Confirms a close with how many copies it marks and leaves, once those have just been read. */
export function CloseAuditDialog({
  auditId,
  missingMarks,
  check,
  onClose,
  onCloseFocus,
}: CloseAuditDialogProps) {
  const t = useTranslations("library.stockAudits.close");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);
  const { marks } = missingMarks;
  const counts = countMarks(marks);

  const close = useConfirmAction({
    mutationFn: async () => {
      try {
        return await Services.stockAudits.closeAudit(auditId, buildStockAuditClose(marks));
      } catch (error) {
        invalidate();
        const conflict = conflictMessage(error);
        // Closed elsewhere: the page turns read-only and takes this dialog with it.
        if (conflict !== undefined) toast.error(conflict);
        else check.mutate();
        throw error;
      }
    },
    onSuccess: (audit) => {
      queryClient.setQueryData(
        queryKeys.detail(LIBRARY_QUERY_MODULE, STOCK_AUDITS_RESOURCE, auditId),
        audit,
      );
      invalidate();
      toast.success(t("closed"));
      onClose();
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: refusalMessage,
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onCloseFocus={onCloseFocus}
      title={t("confirmTitle")}
      description={t("confirmDescription")}
      confirmLabel={t("action")}
      onConfirm={close.confirm}
      isConfirmDisabled={!check.isSuccess}
      isPending={close.isPending}
      error={close.error ?? undefined}
      variant="destructive"
    >
      <div role="status" className="space-y-3 text-sm text-foreground">
        {check.isPending && <p>{t("checking")}</p>}
        {check.isError && (
          <>
            <p>{t("checkFailed")}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                check.mutate();
              }}
            >
              {tCommon("retry")}
            </Button>
          </>
        )}
        {check.isSuccess && (
          <>
            <ul className="list-disc space-y-1 ps-5">
              <li>{t("counts.lost", { count: counts.lost })}</li>
              <li>{t("counts.withdrawn", { count: counts.withdrawn })}</li>
              <li>
                {t("counts.left", {
                  count: Math.max(0, check.data.missingCount - counts.lost - counts.withdrawn),
                })}
              </li>
            </ul>
            <OutdatedMarksNote check={check} />
          </>
        )}
      </div>
    </ResponsiveAlertDialog>
  );
}
