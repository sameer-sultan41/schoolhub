"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";

import { useBookPermissions } from "@/features/library/shared/use-book-permissions";
import { useJobFileDownload } from "@/hooks/use-job-file-download";
import { Services } from "@/services";
import {
  COPY_LABELS_ERROR_FIELD,
  COPY_LABELS_FILENAME,
  COPY_LABELS_MAX,
} from "@/services/modules/library/copies/copies-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";

const NO_COPIES: ReadonlySet<string> = new Set();

/** The copies picked for barcode labels, across titles, and the job that prints them. Held by
 * the directory, so the picks outlive one title's sheet. */
export function useCopyLabels() {
  const t = useTranslations("library.labels");
  const { canExport } = useBookPermissions();
  const [selected, setSelected] = useState(NO_COPIES);

  const job = useJobFileDownload<string[]>({
    module: LIBRARY_QUERY_MODULE,
    start: (copyIds) => Services.bookCopies.triggerCopyLabels(copyIds),
    filename: COPY_LABELS_FILENAME,
    messages: {
      startFailed: t("startFailed"),
      downloadFailed: t("downloadFailed"),
      timedOut: t("timedOut"),
      failed: t("failed"),
      success: (result) => t("success", { count: Number(result?.count ?? 0) }),
    },
    fetchDownloadUrl: ({ jobId }) => Services.bookCopies.fetchLabelsUrl(jobId),
    errorField: COPY_LABELS_ERROR_FIELD,
  });

  const setPicked = useCallback((copyIds: readonly string[], isPicked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const id of copyIds) {
        if (isPicked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  return {
    /** Printing labels takes the export key. */
    canPrint: canExport,
    selected,
    setPicked,
    clear: () => {
      setSelected(NO_COPIES);
    },
    isOverLimit: selected.size > COPY_LABELS_MAX,
    isBusy: job.isBusy,
    isStalled: job.isStalled,
    print: () => {
      job.run([...selected]);
    },
  };
}

export type CopyLabels = ReturnType<typeof useCopyLabels>;
