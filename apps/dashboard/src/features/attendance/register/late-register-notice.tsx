"use client";

import { useLocale, useTranslations } from "next-intl";
import { Alert, Button } from "@schoolhub/ui";

import { useCurrentUser } from "@/hooks/use-current-user";
import { isViewer } from "@/lib/approval-queue";
import { formatDate } from "@/lib/helpers";
import type { RegisterMeta } from "@/services";

export interface LateRegisterNoticeProps {
  meta: RegisterMeta;
  /** Whether a student on the register has no attendance yet. */
  hasUnmarked: boolean;
  /** Whether the viewer may send the register for approval. */
  canSend: boolean;
  onWithdraw: (lateRegisterId: string) => void;
}

/** What a locked day's register needs: who sent it and when, or that it has to be sent. */
export function LateRegisterNotice({
  meta,
  hasUnmarked,
  canSend,
  onWithdraw,
}: LateRegisterNoticeProps) {
  const t = useTranslations("attendance.register.late");
  const locale = useLocale();
  const { data: currentUser } = useCurrentUser();
  const waiting = meta.lateRegister;

  if (waiting) {
    const date = formatDate(waiting.createdAt, locale);
    const isMine = isViewer(waiting.requestedBy, currentUser);
    return (
      <Alert variant="info" appearance="light">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>
            {isMine
              ? t("waitingMine", { date })
              : t("waiting", { name: waiting.requestedByName ?? t("someone"), date })}
          </p>
          {isMine && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                onWithdraw(waiting.id);
              }}
            >
              {t("withdraw")}
            </Button>
          )}
        </div>
      </Alert>
    );
  }
  // Until the viewer's keys are known, neither sentence is known to be true.
  if (!currentUser || !meta.markable || !meta.isLocked || !hasUnmarked) return null;
  return (
    <Alert variant="info" appearance="light">
      {canSend ? t("needsApproval") : t("cannotSend")}
    </Alert>
  );
}
