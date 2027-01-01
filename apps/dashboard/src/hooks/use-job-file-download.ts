"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { useJobPolling } from "@/hooks/use-job-polling";
import { resolveErrorMessage } from "@/lib/error-message";
import { downloadFile } from "@/lib/helpers";
import { ApiError, Services } from "@/services";
import type {
  BackgroundJobRecord,
  ExportJobResult,
  FinishedFileJob,
  StartedFileJob,
} from "@/services/modules/jobs/jobs-service";

export type { FinishedFileJob };

export interface JobFileDownloadMessages {
  startFailed: string;
  downloadFailed: string;
  timedOut: string;
  failed: string;
  /** Receives the succeeded job's `result` (e.g. ID cards' `{count}`). */
  success: (result: Record<string, unknown> | null) => string;
}

interface FileJobOptions {
  /** Namespaces the polling query key (see `useJobPolling`). */
  module: string;
  messages: Omit<JobFileDownloadMessages, "startFailed" | "timedOut">;
  /** Fetches the finished file's link from the module's own route. Left out, the generic
   * `/files/{id}:download` is asked, which answers only for files open to all staff. */
  fetchDownloadUrl?: (job: FinishedFileJob) => Promise<string>;
}

export type JobStallReason = "timedOut" | "unreachable";

export interface UseJobFileWatchOptions extends FileJobOptions {
  jobId: string | null;
  filename: string;
  /** Called each time the watch stops before the job ended: after its time limit, or when the
   * server couldn't be reached. The job may still be running. */
  onStalled: (reason: JobStallReason) => void;
  /** Called once the job needs no more watching: downloaded, failed, or its poll refused. */
  onFinished?: () => void;
  /** For a job that may succeed with nothing to download: called then, in place of the failure
   * message. Left out, a success without a file is a failure. */
  onNoFile?: () => void;
  /** How long to watch before `onStalled`; `useJobPolling`'s default when left out. */
  maxDurationMs?: number;
}

export interface JobFileWatch {
  isBusy: boolean;
  isStalled: boolean;
  /** Watches a stalled job again. */
  resume: () => void;
  progress: number;
  /** The job once it succeeded or failed, for a caller that shows its `result`. */
  finishedJob: BackgroundJobRecord | undefined;
}

export interface UseJobFileDownloadOptions<TArgs> extends FileJobOptions {
  start: (args: TArgs) => Promise<StartedFileJob>;
  /** Fixed when `run` starts a job: a later change does not rename that job's file. A function
   * when the name depends on what `run` was given. */
  filename: string | ((args: TArgs) => string);
  messages: JobFileDownloadMessages;
  /** The field a refused start names, whose own reason is then shown (the labels' `copy_ids`). */
  errorField?: string;
}

export interface JobFileDownload<TArgs> {
  /** Starts a job — or, while one is stalled (timed out / transient poll error), resumes it. */
  run: (args: TArgs) => void;
  isBusy: boolean;
  isStalled: boolean;
  progress: number;
}

/** Watches a job that already started, and downloads its file once it succeeds. */
export function useJobFileWatch({
  module,
  jobId,
  filename,
  messages,
  fetchDownloadUrl,
  onStalled,
  onFinished,
  onNoFile,
  maxDurationMs,
}: UseJobFileWatchOptions): JobFileWatch {
  const tErrors = useTranslations("errors");
  // The job whose terminal outcome (download or failure toast) was already handled, so a
  // re-render — even one that changes `messages` — can never act on it twice.
  const handledJobIdRef = useRef<string | null>(null);

  const { job, isTimedOut, isError, error, resume } = useJobPolling(module, jobId, {
    maxDurationMs,
  });
  // The server definitively refused the poll (a 404/403, not a network blip or 5xx that
  // outlasted the retries): there is no job left to resume, so it is dropped — the button
  // re-enables and the next `run` starts a new one. Mirrors `BulkImportDialog`.
  const isPollRefused = isError && !(error instanceof ApiError && error.isTransient);
  // True until the job reaches a real terminal state — broader than polling, which also
  // stops on a timeout or transient poll failure while the job may still be running
  // server-side.
  const hasActiveJob =
    jobId !== null && job?.status !== "succeeded" && job?.status !== "failed" && !isPollRefused;
  // Unfinished but no longer watched: `run` resumes this job, since a fresh trigger would
  // overwrite `jobId` and orphan it.
  const isStalled = hasActiveJob && (isTimedOut || isError);

  // A mutation, not a bare promise in the effect, so `isDownloadPending` keeps the caller
  // busy through the "job succeeded, URL not fetched yet" gap — otherwise a double-click
  // there would start a second export.
  const { mutate: download, isPending: isDownloadPending } = useMutation({
    mutationFn: async (finished: FinishedFileJob) => ({
      url: fetchDownloadUrl
        ? await fetchDownloadUrl(finished)
        : await Services.jobs.fetchFileDownloadUrl(
            (finished.result as ExportJobResult | null)?.result_file_id ?? "",
          ),
      result: finished.result,
    }),
    onSuccess: ({ url, result }) => {
      downloadFile(url, filename);
      toast.success(messages.success(result));
    },
    onError: (error: unknown) => {
      toast.error(resolveErrorMessage(error, tErrors, messages.downloadFailed));
    },
    onSettled: () => {
      onFinished?.();
    },
  });

  const finish = useEffectEvent(() => {
    onFinished?.();
  });
  const endWithoutFile = useEffectEvent(() => {
    if (onNoFile) onNoFile();
    else toast.error(messages.failed);
    onFinished?.();
  });
  useEffect(() => {
    if (!job || handledJobIdRef.current === job.id) return;
    if (job.status === "succeeded") {
      handledJobIdRef.current = job.id;
      if ((job.result as ExportJobResult | null)?.result_file_id) {
        download({ jobId: job.id, result: job.result });
      } else {
        endWithoutFile();
      }
    } else if (job.status === "failed") {
      handledJobIdRef.current = job.id;
      // `job.error` is raw exception text, never shown (L153).
      toast.error(messages.failed);
      finish();
    }
  }, [job, download, messages.failed]);
  const endRefused = useEffectEvent(() => {
    toast.error(messages.failed);
    onFinished?.();
  });
  useEffect(() => {
    if (isPollRefused) endRefused();
  }, [isPollRefused]);
  const reportStall = useEffectEvent(() => {
    onStalled(isTimedOut ? "timedOut" : "unreachable");
  });
  useEffect(() => {
    if (isStalled) reportStall();
  }, [isStalled]);

  return {
    isBusy: isDownloadPending || (hasActiveJob && !isStalled),
    isStalled,
    resume,
    progress: job?.progress ?? 0,
    finishedJob: job?.status === "succeeded" || job?.status === "failed" ? job : undefined,
  };
}

/**
 * Triggers a `202 + job` endpoint whose result is a file, watches the job, and downloads
 * the file once it succeeds — the shared flow behind the `/staff` and `/students` export
 * buttons and students' ID-card PDF.
 */
export function useJobFileDownload<TArgs = void>({
  start,
  filename,
  errorField,
  ...options
}: UseJobFileDownloadOptions<TArgs>): JobFileDownload<TArgs> {
  const tErrors = useTranslations("errors");
  const [started, setStarted] = useState<(StartedFileJob & { filename: string }) | null>(null);

  const trigger = useMutation({
    // Not `mutationFn: start` — TanStack passes a second (context) argument, which would
    // reach a `start` that happens to take an optional second parameter.
    mutationFn: ({ args }: { args: TArgs; filename: string }) => start(args),
    onSuccess: (job, { filename: startedFilename }) => {
      setStarted({ ...job, filename: startedFilename });
    },
    onError: (error: unknown) => {
      toast.error(resolveErrorMessage(error, tErrors, options.messages.startFailed, errorField));
    },
  });
  const { isBusy, isStalled, resume, progress } = useJobFileWatch({
    ...options,
    fetchDownloadUrl: options.fetchDownloadUrl ?? started?.fetchDownloadUrl,
    jobId: started?.jobId ?? null,
    filename: started?.filename ?? "",
    onStalled: (reason) => {
      toast.error(options.messages[reason === "timedOut" ? "timedOut" : "failed"]);
    },
  });

  return {
    run: (args: TArgs) => {
      if (isStalled) resume();
      else {
        trigger.mutate({
          args,
          filename: typeof filename === "function" ? filename(args) : filename,
        });
      }
    },
    isBusy: trigger.isPending || isBusy,
    isStalled,
    progress,
  };
}
