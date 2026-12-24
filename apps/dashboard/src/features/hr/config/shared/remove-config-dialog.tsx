"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";

export interface RemoveConfigDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  remove: () => Promise<unknown>;
  /** The query module the removed record's lists live under. */
  queryModule: string;
}

/**
 * Removes one HR configuration record (a leave type). A refusal shows inline and the dialog stays
 * open.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open starts with no
 * stale error.
 */
export function RemoveConfigDialog({
  open,
  onOpenChange,
  name,
  remove,
  queryModule,
}: RemoveConfigDialogProps) {
  const t = useTranslations("hr");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(queryModule);

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: remove,
    onSuccess: () => {
      invalidate();
      toast.success(t("config.removed", { name }));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("config.removeTitle", { name })}
      description={t("config.removeDescription")}
      confirmLabel={t("config.remove")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
