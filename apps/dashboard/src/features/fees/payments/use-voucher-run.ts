"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useJobFileWatch, type JobFileWatch } from "@/hooks/use-job-file-download";
import { Services } from "@/services";
import {
  VOUCHER_RUN_FILENAME,
  VOUCHER_RUN_WATCH_MS,
  VOUCHERS_JOB_MODULE,
  VOUCHERS_QUERY_MODULE,
} from "@/services/modules/vouchers/vouchers-constant";
import { voucherRunResult } from "@/services/modules/vouchers/vouchers-helper";

export interface VoucherRun extends JobFileWatch {
  /** The dialog on screen: the form for a new run, the last run's progress or result, or none. */
  view: "form" | "run" | null;
  /** A run was started since the page opened, so there is something to show again. */
  hasRun: boolean;
  setView: (view: VoucherRun["view"]) => void;
  onStarted: (jobId: string) => void;
}

/**
 * The page's current print run: watched to its end whichever tab or dialog is open, its PDF
 * downloaded when ready. The last run stays until another starts.
 */
export function useVoucherRun(): VoucherRun {
  const t = useTranslations("fees.payments.vouchers.run");
  const invalidateVouchers = useInvalidateModule(VOUCHERS_QUERY_MODULE);
  const [jobId, setJobId] = useState<string | null>(null);
  const [view, setView] = useState<VoucherRun["view"]>(null);

  const watch = useJobFileWatch({
    module: VOUCHERS_JOB_MODULE,
    jobId,
    filename: VOUCHER_RUN_FILENAME,
    maxDurationMs: VOUCHER_RUN_WATCH_MS,
    fetchDownloadUrl: (job) => Services.vouchers.fetchVoucherRunDownloadUrl(job.jobId),
    messages: {
      downloadFailed: t("downloadFailed"),
      failed: t("failed"),
      success: (result) => {
        const counts = voucherRunResult(result);
        return t("ready", { count: (counts?.issued ?? 0) + (counts?.reprinted ?? 0) });
      },
    },
    onNoFile: () => {
      toast.warning(t("nothingPrinted"));
    },
    onStalled: () => {
      toast.warning(t("stalled"));
    },
    onFinished: invalidateVouchers,
  });

  return {
    ...watch,
    view,
    hasRun: jobId !== null,
    setView,
    onStarted: (startedJobId) => {
      setJobId(startedJobId);
      setView("run");
    },
  };
}
