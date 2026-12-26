"use client";

import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { type FinishedFileJob, useJobFileWatch } from "@/hooks/use-job-file-download";
import { resolveErrorMessage } from "@/lib/error-message";

/** One export as it was asked for. Nothing here follows the screen afterwards. */
export interface ReportExportRequest {
  /** The report and the format, so the same export is never started twice at once. */
  id: string;
  /** Namespaces the job's polling query key. */
  module: string;
  start: () => Promise<{ jobId: string }>;
  /** The report, its range and the format, for the toasts. Never a person's name. */
  label: string;
  /** Only a hint: storage names the saved file. */
  filename: string;
  fetchDownloadUrl?: (job: FinishedFileJob) => Promise<string>;
}

interface RunningReportExport extends ReportExportRequest {
  /** `null` until the server accepts the export. */
  jobId: string | null;
  /** Watches the job again; set only while it is stalled. */
  resume: (() => void) | null;
}

interface ReportExports {
  running: ReadonlyMap<string, RunningReportExport>;
  start: (request: ReportExportRequest) => void;
}

const ReportExportsContext = createContext<ReportExports | null>(null);

/** The running exports, or `null` outside a `ReportExportsProvider`. */
export function useReportExports(): ReportExports | null {
  return useContext(ReportExportsContext);
}

/**
 * Holds every running report export above the screens that start them, so running another report
 * or leaving the page neither drops an export nor saves its file as another report's.
 */
export function ReportExportsProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("reports");
  const tErrors = useTranslations("errors");
  const [running, setRunning] = useState<ReadonlyMap<string, RunningReportExport>>(new Map());

  function update(id: string, changes: Partial<Pick<RunningReportExport, "jobId" | "resume">>) {
    setRunning((current) => {
      const held = current.get(id);
      return held ? new Map(current).set(id, { ...held, ...changes }) : current;
    });
  }
  function remove(id: string) {
    setRunning((current) => {
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  }

  const { mutate } = useMutation({
    mutationFn: (request: ReportExportRequest) => request.start(),
    onSuccess: ({ jobId }, { id }) => {
      update(id, { jobId });
    },
    onError: (error: unknown, { id }) => {
      toast.error(resolveErrorMessage(error, tErrors, t("export.startFailed")));
      remove(id);
    },
  });

  const value = useMemo<ReportExports>(
    () => ({
      running,
      start: (request) => {
        setRunning((current) =>
          new Map(current).set(request.id, { ...request, jobId: null, resume: null }),
        );
        mutate(request);
      },
    }),
    [running, mutate],
  );

  return (
    <ReportExportsContext.Provider value={value}>
      {children}
      {[...running.values()].map(
        ({ jobId, ...request }) =>
          jobId !== null && (
            <RunningExport
              key={jobId}
              request={request}
              jobId={jobId}
              onStalled={(resume) => {
                update(request.id, { resume });
              }}
              onFinished={() => {
                remove(request.id);
              }}
            />
          ),
      )}
    </ReportExportsContext.Provider>
  );
}

interface RunningExportProps {
  request: ReportExportRequest;
  jobId: string;
  /** Given the way to resume while the job is stalled, else `null`. */
  onStalled: (resume: (() => void) | null) => void;
  onFinished: () => void;
}

/** Follows one export to its file. The toasts say which report: another may be on screen. */
function RunningExport({ request, jobId, onStalled, onFinished }: RunningExportProps) {
  const t = useTranslations("reports");
  const { module, label, filename, fetchDownloadUrl } = request;
  const { isStalled, resume } = useJobFileWatch({
    module,
    jobId,
    filename,
    messages: {
      downloadFailed: t("export.downloadFailed", { label }),
      failed: t("export.failed", { label }),
      success: () => t("export.success", { label }),
    },
    fetchDownloadUrl,
    onStalled: () => {
      onStalled(resume);
    },
    onFinished,
  });

  const showStall = useEffectEvent(() =>
    toast.warning(t("export.stalled", { label }), {
      // It stays: away from the report, this is the only way back to the export.
      duration: Infinity,
      closeButton: true,
      action: { label: t("queued.checkAgain"), onClick: resume },
    }),
  );
  const clearStall = useEffectEvent(() => {
    onStalled(null);
  });
  useEffect(() => {
    if (!isStalled) return undefined;
    const toastId = showStall();
    return () => {
      toast.dismiss(toastId);
    };
  }, [isStalled]);
  useEffect(() => {
    if (!isStalled) clearStall();
  }, [isStalled]);

  return null;
}
