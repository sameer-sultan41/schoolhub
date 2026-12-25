"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import type { FinishedFileJob } from "@/hooks/use-job-file-download";
import {
  PDF_ROW_LIMIT,
  REPORT_EXPORT_FORMATS,
  type ReportFormat,
} from "@/services/shared/report-export";
import { ReportExportsProvider, useReportExports } from "./report-exports-provider";

export interface ReportExportButtonsProps {
  /** Namespaces each export job's polling query key (the report module's query-key module). */
  module: string;
  /** The query of the report on screen. An export belongs to it: the buttons of another report
   * don't show it as running. */
  report: object;
  /** Queues the report on screen in `format`: a `POST` answered `202` + a job. */
  start: (format: ReportFormat) => Promise<{ jobId: string }>;
  /** The downloaded file's name hint for `format`. */
  filenameFor: (format: ReportFormat) => string;
  /** Why the buttons are disabled (no export key, or permissions not yet known), shown as their
   * title; left out, they are enabled. A screen that hides them without the key omits it. */
  disabledReason?: string;
  /** Whether the report has more rows than a PDF may hold: turns Export PDF off and says why. */
  exceedsPdfLimit?: boolean;
  /** Fetches the finished file's link from the report's own route; left out, the generic file
   * link is used. */
  fetchDownloadUrl?: (job: FinishedFileJob) => Promise<string>;
}

/**
 * Export CSV, XLSX and PDF: each a `POST` that queues a job, polled until its file downloads. The
 * `(app)` layout's `ReportExportsProvider` holds the jobs, so an export outlives these buttons.
 * Its copy is the shared `reports` namespace.
 */
export function ReportExportButtons(props: ReportExportButtonsProps) {
  const isHeld = useReportExports() !== null;
  // Rendered on their own (a component test), the buttons hold their exports themselves.
  return isHeld ? (
    <ExportButtons {...props} />
  ) : (
    <ReportExportsProvider>
      <ExportButtons {...props} />
    </ReportExportsProvider>
  );
}

function ExportButtons({
  module,
  report,
  start,
  filenameFor,
  disabledReason,
  exceedsPdfLimit = false,
  fetchDownloadUrl,
}: ReportExportButtonsProps) {
  const t = useTranslations("reports");
  const pdfNoteId = useId();
  const held = useReportExports();

  return (
    <div role="group" aria-label={t("export.label")} className="flex flex-wrap gap-2">
      {REPORT_EXPORT_FORMATS.map((format) => {
        const id = JSON.stringify([module, report, format]);
        const running = held?.running.get(id);
        const resume = running?.resume;
        const isBusy = running !== undefined && !resume;
        const isPdfOff = exceedsPdfLimit && format === "pdf";
        const label = isBusy ? "exporting" : resume ? "checkStatus" : "button";

        return (
          // On a wrapping `<span>`: a disabled button gets no hover, so it could not show its title.
          <span key={format} title={disabledReason}>
            <Button
              variant="outline"
              disabled={disabledReason !== undefined || isPdfOff || isBusy}
              aria-describedby={isPdfOff ? pdfNoteId : undefined}
              onClick={() => {
                if (resume) resume();
                else {
                  held?.start({
                    id,
                    module,
                    start: () => start(format),
                    filename: filenameFor(format),
                    fetchDownloadUrl,
                  });
                }
              }}
            >
              {t(`export.${label}`, { format: t(`formats.${format}`) })}
            </Button>
          </span>
        );
      })}
      {exceedsPdfLimit && (
        <p id={pdfNoteId} className="w-full text-sm text-muted-foreground">
          {t("export.pdfTooLarge", { rowLimit: PDF_ROW_LIMIT })}
        </p>
      )}
    </div>
  );
}
