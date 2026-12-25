"use client";

import { useTranslations } from "next-intl";
import { Card } from "@schoolhub/ui";

import { NO_FEE_REASON_KEYS } from "@/features/transport/shared/transport-labels";
import { ReconciliationStateBadge } from "@/features/transport/shared/transport-status-badge";
import {
  NO_FEE_REASONS,
  RECONCILIATION_STATES,
} from "@/services/modules/transport/reports/transport-reports-constant";

/** What each state means and what to do about it. "No fee set" has three meanings; a row with it
 * says which one applies. */
export function ReconciliationLegend() {
  const t = useTranslations("transport");
  return (
    <Card>
      <div className="space-y-4 p-6">
        <h2 className="font-medium text-foreground">{t("reports.legendTitle")}</h2>
        <dl className="space-y-4 text-sm">
          {RECONCILIATION_STATES.map((state) => (
            <div key={state} className="space-y-1">
              <dt>
                <ReconciliationStateBadge state={state} />
              </dt>
              <dd className="text-muted-foreground">
                {t(`reports.states.${state}.meaning`)}
                {state === "no_fee_set" && (
                  <ul className="mt-1 list-disc space-y-1 ps-5">
                    {NO_FEE_REASONS.map((reason) => (
                      <li key={reason}>
                        <span className="font-medium text-foreground">
                          {t(NO_FEE_REASON_KEYS[reason])}
                        </span>{" "}
                        {t(`reports.noFeeMeaning.${reason}`)}
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}
