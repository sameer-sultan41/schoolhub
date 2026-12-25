"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { conflictMessage } from "@/lib/conflict-message";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

export interface DeleteLibraryRecordDialogProps {
  onOpenChange: (open: boolean) => void;
  /** The record's name, shown in the title. */
  name: string;
  description: string;
  remove: () => Promise<unknown>;
}

/** Deletes one title or category. The server refuses one still in use (409); its reason shows
 * inline and the dialog stays open. Mounted by the caller only while open. */
export function DeleteLibraryRecordDialog({
  onOpenChange,
  name,
  description,
  remove,
}: DeleteLibraryRecordDialogProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LIBRARY_QUERY_MODULE);

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: remove,
    onSuccess: () => {
      invalidate();
      toast.success(t("delete.deleted", { name }));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: conflictMessage,
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t("delete.title", { name })}
      description={description}
      confirmLabel={t("delete.confirm")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
