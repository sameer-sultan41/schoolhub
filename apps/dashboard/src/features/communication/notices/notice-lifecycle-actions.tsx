"use client";

import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Button } from "@schoolhub/ui";

import { useCurrentUser } from "@/hooks/use-current-user";
import { saveBlob } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { Services, type NoticeRecord } from "@/services";
import {
  canEditNotice,
  canSubmitNotice,
  isNoticeSubmitter,
  isPendingNotice,
  noticePdfName,
} from "@/services/modules/notices/notices-helper";

import type { NoticeTransition } from "./notice-action-dialog";

export type NoticeAction = NoticeTransition | "edit";

export interface NoticeLifecycleActionsProps {
  notice: NoticeRecord;
  onAction: (action: NoticeAction, notice: NoticeRecord) => void;
}

/**
 * A notice's lifecycle, each gated on key and state (D6): Edit and Submit for approval on a
 * draft (`communication.notice.update`; `:submit` maps to it), Approve and publish and Return to
 * draft on a notice pending approval (`.publish`), and Download PDF for any viewer. Approve is
 * disabled, with the reason, for the person who submitted it (`submitted_by`, G6); the server
 * refuses them too.
 */
export function NoticeLifecycleActions({ notice, onAction }: NoticeLifecycleActionsProps) {
  const t = useTranslations("communication.notices");
  const { data: user } = useCurrentUser();
  const canUpdate = hasPermission(user, "communication.notice.update");
  const canPublish = hasPermission(user, "communication.notice.publish");
  const isSubmitter = isNoticeSubmitter(notice, user?.id);

  const download = useMutation({
    mutationFn: () => Services.notices.downloadNotice(notice.id),
    onSuccess: (blob) => {
      saveBlob(blob, noticePdfName(notice));
    },
    onError: () => {
      toast.error(t("downloadFailed"));
    },
  });

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {canUpdate && canEditNotice(notice) && (
          <Button
            variant="outline"
            onClick={() => {
              onAction("edit", notice);
            }}
          >
            {t("actions.edit")}
          </Button>
        )}
        {canUpdate && canSubmitNotice(notice) && (
          <Button
            variant="primary"
            onClick={() => {
              onAction("submit", notice);
            }}
          >
            {t("actions.submit")}
          </Button>
        )}
        {canPublish && isPendingNotice(notice) && (
          <Button
            variant="primary"
            disabled={isSubmitter}
            aria-describedby={isSubmitter ? `notice-${notice.id}-submitter` : undefined}
            onClick={() => {
              onAction("publish", notice);
            }}
          >
            {t("actions.publish")}
          </Button>
        )}
        {canPublish && isPendingNotice(notice) && (
          <Button
            variant="outline-danger"
            onClick={() => {
              onAction("returnToDraft", notice);
            }}
          >
            {t("actions.returnToDraft")}
          </Button>
        )}
        <Button
          variant="outline"
          isLoading={download.isPending}
          loadingLabel={t("downloading")}
          onClick={() => {
            download.mutate();
          }}
        >
          {t("actions.download")}
        </Button>
      </div>
      {canPublish && isPendingNotice(notice) && isSubmitter && (
        <p id={`notice-${notice.id}-submitter`} className="text-sm text-muted-foreground">
          {t("submitterBlocked")}
        </p>
      )}
    </div>
  );
}
