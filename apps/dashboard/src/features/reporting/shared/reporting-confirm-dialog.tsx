"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useOpenerFocus } from "@/hooks/use-opener-focus";
import { ApiError } from "@/services";
import { SAVED_REPORTING_QUERY_MODULE } from "@/services/shared/reporting-list";

export interface ReportingConfirmDialogProps<TResult> {
  title: string;
  description: string;
  confirmLabel: string;
  isDestructive?: boolean;
  action: () => Promise<TResult>;
  /** Said once it is done. */
  doneMessage: (result: TResult) => string;
  onDone?: (result: TResult) => void;
  /** What a 409 `conflict` means here: the shared text only says to reload. */
  conflictText?: string;
  onClose: () => void;
}

/** Confirms one action on a saved report or a schedule. A refusal stays in the dialog, and the
 * lists are read again either way: somebody else may have acted first. */
export function ReportingConfirmDialog<TResult>({
  title,
  description,
  confirmLabel,
  isDestructive = false,
  action,
  doneMessage,
  onDone,
  conflictText,
  onClose,
}: ReportingConfirmDialogProps<TResult>) {
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(SAVED_REPORTING_QUERY_MODULE);
  const restoreFocus = useOpenerFocus();

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: action,
    networkMode: "always",
    onSuccess: (result) => {
      onDone?.(result);
      invalidate();
      toast.success(doneMessage(result));
    },
    close: onClose,
    onError: invalidate,
    fallbackMessage: tCommon("submitFailed"),
    describeError: (refusal) =>
      refusal instanceof ApiError && refusal.code === "conflict" ? conflictText : undefined,
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      onConfirm={confirm}
      isPending={isPending}
      onCloseFocus={restoreFocus}
      error={error ?? undefined}
      variant={isDestructive ? "destructive" : undefined}
    />
  );
}
