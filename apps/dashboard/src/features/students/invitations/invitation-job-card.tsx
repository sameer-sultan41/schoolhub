"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Progress } from "@schoolhub/ui";

import type { InvitationJob } from "./use-invitation-job";

export interface InvitationJobCardProps {
  job: InvitationJob;
  onDismiss: () => void;
  onReadAgain: () => void;
}

/** What the sending job is doing, then how many it invited and why it left the others out. */
export function InvitationJobCard({
  job: { status, progress, result },
  onDismiss,
  onReadAgain,
}: InvitationJobCardProps) {
  const t = useTranslations("students.invitations.job");
  const tCommon = useTranslations("common");

  if (status === "running") {
    return (
      <JobAlert>
        <p>{t("running", { progress })}</p>
        <Progress value={progress} aria-label={t("progressLabel")} />
        <p className="text-muted-foreground">{t("canLeave")}</p>
      </JobAlert>
    );
  }
  if (status === "unread") {
    return (
      <JobAlert
        action={
          <Button variant="outline" size="sm" onClick={onReadAgain}>
            {tCommon("retry")}
          </Button>
        }
      >
        <p>{t("unread")}</p>
      </JobAlert>
    );
  }

  return (
    <JobAlert
      variant={status === "succeeded" ? "info" : "warning"}
      action={
        <Button variant="outline" size="sm" onClick={onDismiss}>
          {tCommon("close")}
        </Button>
      }
    >
      {/* The server's own text is untranslated, so it is never shown. */}
      {status !== "succeeded" && <p className="font-medium">{t(status)}</p>}
      {result && (
        <>
          <p className="font-medium">{t("invited", { count: result.invited })}</p>
          {result.reasons.length > 0 && (
            <ul className="list-disc space-y-0.5 ps-5" aria-label={t("reasonsLabel")}>
              {result.reasons.map(({ code, count }) => (
                <li key={code}>{t(`reasons.${code}`, { count })}</li>
              ))}
            </ul>
          )}
          {result.notAttempted > 0 && <p>{t("notAttempted", { count: result.notAttempted })}</p>}
        </>
      )}
    </JobAlert>
  );
}

function JobAlert({
  variant = "info",
  action,
  children,
}: {
  variant?: "info" | "warning";
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Alert variant={variant} appearance="light" role="status">
      <AlertDescription className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 grow space-y-1.5">{children}</div>
        {action}
      </AlertDescription>
    </Alert>
  );
}
