"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type AnnouncementRecord } from "@/services";
import { ANNOUNCEMENTS_QUERY_MODULE } from "@/services/modules/announcements/announcements-constant";

export interface DeleteAnnouncementDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  announcement: AnnouncementRecord;
  /** Runs after the delete, e.g. to close a detail sheet showing it. */
  onDeleted?: () => void;
}

/**
 * Confirms deleting a draft. A refusal (the draft was published meanwhile) shows inline.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function DeleteAnnouncementDialog({
  open,
  onOpenChange,
  announcement,
  onDeleted,
}: DeleteAnnouncementDialogProps) {
  const t = useTranslations("communication.announcements.delete");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(ANNOUNCEMENTS_QUERY_MODULE);

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.announcements.deleteAnnouncement(announcement.id),
    onSuccess: () => {
      invalidate();
      toast.success(t("done"));
      onOpenChange(false);
      onDeleted?.();
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description", { title: announcement.title })}
      confirmLabel={t("confirm")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
