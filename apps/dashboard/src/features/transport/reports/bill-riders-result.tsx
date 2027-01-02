"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Progress } from "@schoolhub/ui";

import { toBillRidersResult } from "@/services/modules/transport/reports/transport-reports-helper";
import type { BillRidersRun } from "./use-bill-riders";

/** The billing's progress, then the job's own counts and whom it could not bill, and why. */
export function BillRidersResult({
  run: { endedJob, progress, isStalled, isPollRefused, resume },
}: {
  run: BillRidersRun;
}) {
  const t = useTranslations("transport.reports.billRiders");

  if (endedJob?.status === "failed") {
    return (
      <Alert variant="destructive" role="alert">
        <AlertDescription>{endedJob.error ?? t("failed")}</AlertDescription>
      </Alert>
    );
  }

  if (endedJob) {
    const { billed, nothingOwed, refused } = toBillRidersResult(endedJob.result);
    // A student can be refused for two sessions, one row each.
    const refusedStudents = new Set(refused.map((rider) => rider.student_id)).size;
    return (
      <div className="space-y-4 text-sm">
        <div role="status" className="space-y-1">
          <p className="font-medium text-foreground">{t("billed", { count: billed })}</p>
          {nothingOwed > 0 && (
            <p className="text-muted-foreground">{t("nothingOwed", { count: nothingOwed })}</p>
          )}
          {refused.length > 0 && (
            <p className="text-muted-foreground">{t("refused", { count: refusedStudents })}</p>
          )}
        </div>
        {refused.length > 0 && (
          <ul aria-label={t("refusedList")} className="divide-y divide-border">
            {refused.map((rider) => (
              <li key={`${rider.student_id}:${rider.session_id}`} className="py-2">
                <p className="font-medium">
                  {rider.student_name} <span dir="ltr">({rider.admission_number})</span>
                </p>
                <p className="text-muted-foreground">{rider.session_name}</p>
                <p className="text-muted-foreground">{rider.reason}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (isStalled || isPollRefused) {
    return (
      <div role="status" className="space-y-3 text-sm">
        <p>{t(isPollRefused ? "pollRefused" : "stalled")}</p>
        {isStalled && (
          <Button type="button" variant="outline" onClick={resume}>
            {t("checkAgain")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p role="status" className="text-sm text-muted-foreground">
        {t("running", { progress })}
      </p>
      <Progress value={progress} aria-label={t("progressLabel")} />
      <p className="text-xs text-muted-foreground">{t("canClose")}</p>
    </div>
  );
}
