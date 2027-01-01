"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import type { GrantDecision } from "@/features/fees/shared/grant-decision";

export interface GrantDecisionButtonsProps {
  /** The grant's name, for the buttons' accessible names. */
  name: string;
  onDecide: (decision: GrantDecision) => void;
}

/** Approve and Reject on a discount's or an award's row. */
export function GrantDecisionButtons({ name, onDecide }: GrantDecisionButtonsProps) {
  const t = useTranslations("fees");
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="primary"
        appearance="light"
        size="sm"
        aria-label={t("grants.decision.approveRow", { name })}
        onClick={() => {
          onDecide("approve");
        }}
      >
        {t("grants.decision.approve")}
      </Button>
      <Button
        variant="destructive"
        appearance="light"
        size="sm"
        aria-label={t("grants.decision.rejectRow", { name })}
        onClick={() => {
          onDecide("reject");
        }}
      >
        {t("grants.decision.reject")}
      </Button>
    </div>
  );
}
