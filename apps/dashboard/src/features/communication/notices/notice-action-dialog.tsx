"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useDescribeAudience } from "@/features/communication/audience/audience-summary";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type NoticeRecord } from "@/services";
import { NOTICES_QUERY_MODULE } from "@/services/modules/notices/notices-constant";

export type NoticeTransition = "submit" | "publish" | "returnToDraft";

const CALL: Record<NoticeTransition, (id: string) => Promise<NoticeRecord>> = {
  submit: (id) => Services.notices.submitNotice(id),
  publish: (id) => Services.notices.publishNotice(id),
  returnToDraft: (id) => Services.notices.returnNoticeToDraft(id),
};

export interface NoticeActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notice: NoticeRecord;
  action: NoticeTransition;
}

/**
 * Confirms one notice transition: Submit for approval, Approve and publish (restating who it
 * reaches), or Return to draft (the drafter edits and resubmits; there is no comment, G7). The
 * server's refusal (the submitter approving their own notice, under `approved_by`; an audience
 * that resolves to nobody; a notice that already moved on) shows inline in its own words and
 * the dialog stays open.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function NoticeActionDialog({
  open,
  onOpenChange,
  notice,
  action,
}: NoticeActionDialogProps) {
  const t = useTranslations("communication.notices.lifecycle");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(NOTICES_QUERY_MODULE);
  const describeAudience = useDescribeAudience();

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => CALL[action](notice.id),
    onSuccess: () => {
      invalidate();
      toast.success(t(`${action}.done`));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${action}.title`)}
      description={t(`${action}.description`, { title: notice.title })}
      confirmLabel={t(`${action}.confirm`)}
      variant={action === "returnToDraft" ? "destructive" : undefined}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    >
      {action === "publish" && (
        <p className="text-sm text-foreground">
          {t("publish.reaches", { audience: describeAudience(notice) })}
        </p>
      )}
    </ResponsiveAlertDialog>
  );
}
