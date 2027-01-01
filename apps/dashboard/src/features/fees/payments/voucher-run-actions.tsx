"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Printer } from "lucide-react";

import { FeesTabHeader } from "@/features/fees/shared/fees-tab-header";
import type { VoucherRun } from "./use-voucher-run";

/** The Vouchers tab's print button, and the way back to the last run. One run at a time. */
export function VoucherRunActions({ run }: { run: VoucherRun }) {
  const t = useTranslations("fees.payments.vouchers.run");

  return (
    <FeesTabHeader>
      {run.hasRun && (
        <Button
          variant="outline"
          onClick={() => {
            run.setView("run");
          }}
        >
          {run.isBusy ? t("showProgress", { progress: run.progress }) : t("showResult")}
        </Button>
      )}
      <Button
        variant="primary"
        disabled={run.isBusy}
        onClick={() => {
          run.setView("form");
        }}
      >
        <Printer aria-hidden="true" />
        {t("action")}
      </Button>
    </FeesTabHeader>
  );
}
