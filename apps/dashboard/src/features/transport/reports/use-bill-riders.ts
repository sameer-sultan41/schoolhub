"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";

import { useInvalidateBilledItems } from "@/features/fees/invoices/use-invalidate-billed-items";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useIdempotencyKey } from "@/hooks/use-idempotency-key";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useJobPolling } from "@/hooks/use-job-polling";
import { ApiError, Services, type BillRidersInput } from "@/services";
import { FEE_INVOICES_QUERY_MODULE } from "@/services/modules/fee-invoices/fee-invoices-constant";
import { BILL_RIDERS_JOB_MODULE } from "@/services/modules/transport/reports/transport-reports-constant";
import type { BillRidersFormValues } from "@/services/modules/transport/reports/transport-reports.schema";

/**
 * Starts Bill now for a month's riders (`202` + a job) and watches the job to its end, then
 * reloads the invoices, the charges and the report. The `Idempotency-Key` is kept until the
 * server accepts or the month changes, so a retry after a lost response queues no second job.
 */
export function useBillRiders(
  form: UseFormReturn<BillRidersFormValues>,
  input: BillRidersInput | null,
) {
  const tCommon = useTranslations("common");
  const invalidateInvoices = useInvalidateModule(FEE_INVOICES_QUERY_MODULE);
  const invalidateBilledItems = useInvalidateBilledItems();
  const idempotencyKey = useIdempotencyKey(form);
  const [jobId, setJobId] = useState<string | null>(null);

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: () => {
      if (!input) throw new Error("The form was submitted without a month.");
      return Services.transportReports.billRiders(input, idempotencyKey.current());
    },
    knownFields: ["month"],
    onSuccess: (accepted) => {
      idempotencyKey.clear();
      setJobId(accepted.jobId);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  const { job, isTimedOut, isError, error, resume } = useJobPolling(BILL_RIDERS_JOB_MODULE, jobId);
  const hasEnded = job?.status === "succeeded" || job?.status === "failed";
  // The server refused the poll outright: nothing to watch.
  const isPollRefused = isError && !(error instanceof ApiError && error.isTransient);

  const reload = useEffectEvent(() => {
    invalidateInvoices();
    invalidateBilledItems();
  });
  // A failed job may have billed some students first.
  useEffect(() => {
    if (hasEnded) reload();
  }, [hasEnded]);

  return {
    handleSubmit,
    formError,
    isPending,
    isStarted: jobId !== null,
    /** The job once it has ended. */
    endedJob: hasEnded ? job : undefined,
    progress: job?.progress ?? 0,
    isPollRefused,
    /** The watch stopped while the job may still be running. */
    isStalled: !hasEnded && !isPollRefused && (isTimedOut || isError),
    resume,
  };
}
export type BillRidersRun = ReturnType<typeof useBillRiders>;
