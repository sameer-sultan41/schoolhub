"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";

import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { useJobPolling } from "@/hooks/use-job-polling";
import { ApiError, Services } from "@/services";
import {
  LEAVE_BALANCES_QUERY_MODULE,
  YEAR_CLOSE_ERROR_FIELDS,
} from "@/services/modules/leave-balances/leave-balances-constant";
import { toYearCloseResult } from "@/services/modules/leave-balances/leave-balances-helper";
import type { YearCloseFormValues } from "@/services/modules/leave-balances/leave-balances.schema";

/**
 * Starts the year close (`202` + a job) and watches it to its end. No idempotency key: the close
 * itself is idempotent, so a second run of the same year carries nothing twice. The balances
 * reload when the job ends, so the next year's rows show.
 */
export function useYearClose(form: UseFormReturn<YearCloseFormValues>) {
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(LEAVE_BALANCES_QUERY_MODULE);
  const [jobId, setJobId] = useState<string | null>(null);
  const handledJobRef = useRef<string | null>(null);

  const submit = useFormDialogSubmit({
    form,
    mutationFn: (values: YearCloseFormValues) =>
      Services.leaveBalances.startYearClose(values.year_end),
    knownFields: YEAR_CLOSE_ERROR_FIELDS,
    onSuccess: (accepted) => {
      setJobId(accepted.job_id);
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  const { job, isTimedOut, isError, error, resume } = useJobPolling(
    LEAVE_BALANCES_QUERY_MODULE,
    jobId,
  );
  const hasEnded = job?.status === "succeeded" || job?.status === "failed";
  const isPollRefused = isError && !(error instanceof ApiError && error.isTransient);
  const isWatching = jobId !== null && !hasEnded && !isPollRefused;

  useEffect(() => {
    if (!job || handledJobRef.current === job.id || !hasEnded) return;
    handledJobRef.current = job.id;
    invalidate();
  }, [job, hasEnded, invalidate]);

  return {
    handleSubmit: submit.handleSubmit,
    formError: submit.formError,
    isPending: submit.isPending,
    isStarted: jobId !== null,
    /** The finished job's result; `null` until it succeeds. */
    result: job?.status === "succeeded" ? toYearCloseResult(job.result) : null,
    // `job.error` is the raw exception text (`hr_leave/tasks.py`), so it is never shown.
    hasFailed: job?.status === "failed",
    isRunning: isWatching && !isTimedOut && !isError,
    isStalled: isWatching && (isTimedOut || isError),
    isPollRefused,
    resume,
  };
}
