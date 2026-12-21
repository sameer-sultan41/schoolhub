"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription, AlertTitle, Button } from "@schoolhub/ui";

import type { YearCloseResult as Result } from "@/services";
import { YEAR_CLOSE_NO_NEXT_SESSION } from "@/services/modules/leave-balances/leave-balances-constant";

export interface YearCloseResultProps {
  result: Result | null;
  failure: string | null;
  isRunning: boolean;
  isStalled: boolean;
  isPollRefused: boolean;
  onResume: () => void;
}

/** The year close job's state: running, stalled, failed, deferred for want of a session, or done
 * with its counts. */
export function YearCloseResult({
  result,
  failure,
  isRunning,
  isStalled,
  isPollRefused,
  onResume,
}: YearCloseResultProps) {
  const t = useTranslations("hr.balances.yearClose");

  if (result?.deferred_reason === YEAR_CLOSE_NO_NEXT_SESSION) {
    return (
      <Alert variant="warning" role="status">
        <AlertTitle>{t("deferredTitle")}</AlertTitle>
        <AlertDescription>{t("deferredNoNextSession")}</AlertDescription>
      </Alert>
    );
  }
  if (result) {
    return (
      <div className="space-y-2 text-sm" role="status">
        <p className="font-medium">
          {t("done", { closed: result.closed, carried: result.carried_total })}
        </p>
        {result.failed > 0 && (
          <Alert variant="destructive">
            <AlertDescription>{t("failedCount", { count: result.failed })}</AlertDescription>
          </Alert>
        )}
        {result.overdrawn.length > 0 && (
          <Alert variant="warning">
            <AlertDescription>
              {t("overdrawn", { count: result.overdrawn.length })}
            </AlertDescription>
          </Alert>
        )}
      </div>
    );
  }
  if (failure !== null) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{failure || t("failed")}</AlertDescription>
      </Alert>
    );
  }
  if (isPollRefused) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{t("pollRefused")}</AlertDescription>
      </Alert>
    );
  }
  if (isStalled) {
    return (
      <div className="space-y-2">
        <Alert variant="warning">
          <AlertDescription>{t("stalled")}</AlertDescription>
        </Alert>
        <Button type="button" variant="outline" size="sm" onClick={onResume}>
          {t("checkAgain")}
        </Button>
      </div>
    );
  }
  return (
    <p className="text-sm text-muted-foreground" role="status">
      {isRunning ? t("running") : t("queued")}
    </p>
  );
}
