"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useDescribeAudience } from "@/features/communication/audience/audience-summary";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type AnnouncementRecord } from "@/services";
import { ANNOUNCEMENTS_QUERY_MODULE } from "@/services/modules/announcements/announcements-constant";

import { useCampusName } from "./use-campus-name";

export interface PublishAnnouncementDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  announcement: AnnouncementRecord;
}

/**
 * Confirms a publish, restating who it reaches ("Guardians of Class 6, Class 7 · Main campus").
 * The server's refusal (an audience that resolves to nobody, a class from another school, a
 * row already published) shows inline in its own words and the dialog stays open.
 *
 * Mounting contract: the caller mounts this only while it is open, so every open starts with
 * no stale error.
 */
export function PublishAnnouncementDialog({
  open,
  onOpenChange,
  announcement,
}: PublishAnnouncementDialogProps) {
  const t = useTranslations("communication.announcements.publish");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(ANNOUNCEMENTS_QUERY_MODULE);
  const describeAudience = useDescribeAudience();
  const campusName = useCampusName();

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.announcements.publishAnnouncement(announcement.id),
    onSuccess: () => {
      invalidate();
      toast.success(t("done"));
      onOpenChange(false);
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
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    >
      <p className="text-sm text-foreground">
        {t("reaches", {
          audience: describeAudience(announcement),
          campus: campusName(announcement.campus_id),
        })}
      </p>
    </ResponsiveAlertDialog>
  );
}
