"use client";

import type { Ref } from "react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Progress } from "@schoolhub/ui";

import type { InvitationJob } from "./use-invitation-job";

export interface InvitationJobCardProps {
  job: InvitationJob;
  onDismiss: () => void;
  onReadAgain: () => void;
  /** Takes the focus when the control that had it goes away. */
  ref: Ref<HTMLDivElement>;
}

/** What the sending job is doing, then how many it invited and why it left the others out. */
export function InvitationJobCard({
  job: { status, progress, result },
  onDismiss,
  onReadAgain,
  ref,
}: InvitationJobCardProps) {
  const t = useTranslations("students.invitations.job");
  const tCommon = useTranslations("common");
  const isOver = status !== "running" && status !== "unread";
  const isShort = status === "failed" || status === "lost";

  return (
    <div ref={ref} tabIndex={-1} role="group" aria-label={t("label")}>
      <Alert variant={isShort ? "warning" : "info"} appearance="light" role="none">
        <AlertDescription className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 grow space-y-1.5">
            {/* Read out when it changes: the start and the end, not each step between. The
             * server's own error text is untranslated, so it is never shown. */}
            <p role="status" className="font-medium">
              {status === "succeeded"
                ? t("invited", { count: result?.invited ?? 0 })
                : t(`status.${status}`)}
            </p>
            {status === "running" && (
              <>
                <Progress value={progress} aria-label={t("progressLabel")} />
                <p className="text-muted-foreground">{t("running", { progress })}</p>
              </>
            )}
            {isShort && result && <p>{t("invited", { count: result.invited })}</p>}
            {isOver && result && result.reasons.length > 0 && (
              <ul className="list-disc space-y-0.5 ps-5" aria-label={t("reasonsLabel")}>
                {result.reasons.map(({ code, count }) => (
                  <li key={code}>{t(`reasons.${code}`, { count })}</li>
                ))}
              </ul>
            )}
            {isOver && result && result.notAttempted > 0 && (
              <p>{t("notAttempted", { count: result.notAttempted })}</p>
            )}
          </div>
          {status === "unread" && (
            <Button variant="outline" size="sm" onClick={onReadAgain}>
              {tCommon("retry")}
            </Button>
          )}
          {isOver && (
            <Button variant="outline" size="sm" onClick={onDismiss}>
              {tCommon("close")}
            </Button>
          )}
        </AlertDescription>
      </Alert>
    </div>
  );
}
