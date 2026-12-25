"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Download } from "lucide-react";

import { useJobFileDownload } from "@/hooks/use-job-file-download";
import { Services, type BookTitleExportInput, type LibraryExportFormat } from "@/services";
import { TITLE_EXPORT_FILENAME } from "@/services/modules/library/titles/titles-constant";
import { LIBRARY_EXPORT_FORMATS, LIBRARY_QUERY_MODULE } from "@/services/shared/library";

export interface TitleExportButtonsProps {
  /** The list's own search and filters: the file holds the titles they match. */
  filters: Omit<BookTitleExportInput, "format">;
}

/** Export the listed titles as CSV or XLSX, one row per copy. */
export function TitleExportButtons({ filters }: TitleExportButtonsProps) {
  const t = useTranslations("library");
  return (
    <div role="group" aria-label={t("export.label")} className="flex flex-wrap gap-2.5">
      {LIBRARY_EXPORT_FORMATS.map((format) => (
        <TitleExportButton key={format} format={format} filters={filters} />
      ))}
    </div>
  );
}

interface TitleExportButtonProps extends TitleExportButtonsProps {
  format: LibraryExportFormat;
}

/** One format's button, with its own job: both formats can export side by side. */
function TitleExportButton({ filters, format }: TitleExportButtonProps) {
  const t = useTranslations("library.export");
  const formatName = useTranslations("reports.formats")(format);
  const job = useJobFileDownload({
    module: LIBRARY_QUERY_MODULE,
    start: () => Services.bookTitles.triggerTitleExport({ ...filters, format }),
    filename: `${TITLE_EXPORT_FILENAME}.${format}`,
    messages: {
      startFailed: t("startFailed"),
      downloadFailed: t("downloadFailed"),
      timedOut: t("timedOut"),
      failed: t("failed"),
      success: () => t("success"),
    },
    fetchDownloadUrl: ({ jobId }) => Services.bookTitles.fetchExportUrl(jobId),
  });

  function label() {
    if (job.isBusy) return t("exporting", { format: formatName });
    return t(job.isStalled ? "checkStatus" : "button", { format: formatName });
  }

  return (
    <Button
      variant="outline"
      disabled={job.isBusy}
      onClick={() => {
        job.run();
      }}
    >
      <Download aria-hidden="true" />
      {label()}
    </Button>
  );
}
