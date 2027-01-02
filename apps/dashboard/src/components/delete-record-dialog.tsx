"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";

export interface DeleteRecordDialogProps {
  onOpenChange: (open: boolean) => void;
  /** The record's name, shown in the title and the toast. */
  name: string;
  description: string;
  remove: () => Promise<unknown>;
  /** Refreshes what the deletion changes. */
  onDeleted: () => void;
  /** Another word than "Delete" for the title, the button and the toast. */
  labels?: { title: string; confirm: string; deleted: string };
  /** The caller's wording for a refusal; `conflictMessage` shows a 409's own reason. */
  describeError?: (error: unknown) => string | undefined;
}

/** Deletes one record. A refusal shows inline and the dialog stays open. Mounted by the caller
 * only while open, so every open starts with no stale error. */
export function DeleteRecordDialog({
  onOpenChange,
  name,
  description,
  remove,
  onDeleted,
  labels,
  describeError,
}: DeleteRecordDialogProps) {
  const t = useTranslations("deleteRecord");
  const tCommon = useTranslations("common");

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: remove,
    onSuccess: () => {
      onDeleted();
      toast.success(labels?.deleted ?? t("deleted", { name }));
    },
    close: () => {
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError,
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={labels?.title ?? t("title", { name })}
      description={description}
      confirmLabel={labels?.confirm ?? tCommon("delete")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
