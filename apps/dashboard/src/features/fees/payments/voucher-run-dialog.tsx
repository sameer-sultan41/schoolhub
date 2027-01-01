"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Loader2 } from "lucide-react";

import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import { VoucherRunOutcome } from "./voucher-run-outcome";
import type { VoucherRun } from "./use-voucher-run";

/** The last run's progress, then its result. Closing it does not stop the run or its download. */
export function VoucherRunDialog({ run, onClose }: { run: VoucherRun; onClose: () => void }) {
  const t = useTranslations("fees.payments.vouchers.run");
  const tCommon = useTranslations("common");

  return (
    <ResponsiveDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <ResponsiveDialogContent className="max-w-lg" closeLabel={tCommon("close")}>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{t("title")}</ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody className="max-h-[65vh] space-y-4 overflow-y-auto pe-1">
          <RunState run={run} />
        </ResponsiveDialogBody>
        <ResponsiveDialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("done")}
          </Button>
          {!run.isBusy && (
            <Button
              type="button"
              onClick={() => {
                run.setView("form");
              }}
            >
              {t("another")}
            </Button>
          )}
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function RunState({ run }: { run: VoucherRun }) {
  const t = useTranslations("fees.payments.vouchers.run");

  if (run.finishedJob) return <VoucherRunOutcome job={run.finishedJob} />;
  if (run.isBusy) {
    return (
      <div role="status" className="space-y-1 text-sm text-muted-foreground">
        <p className="flex items-center gap-2">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          {t("running", { progress: run.progress })}
        </p>
        <p>{t("mayClose")}</p>
      </div>
    );
  }
  return (
    <div role="status" className="space-y-3 text-sm">
      <p>{t(run.isStalled ? "stalled" : "pollFailed")}</p>
      {run.isStalled && (
        <Button type="button" variant="outline" onClick={run.resume}>
          {t("resume")}
        </Button>
      )}
    </div>
  );
}
