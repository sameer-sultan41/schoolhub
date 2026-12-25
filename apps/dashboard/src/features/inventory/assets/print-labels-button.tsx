"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Printer } from "lucide-react";

import { useJobFileDownload } from "@/hooks/use-job-file-download";
import { Services } from "@/services";
import {
  ASSET_LABELS_FILENAME,
  LABELS_MAX,
} from "@/services/modules/inventory/assets/assets-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** The label job's own counts: `skipped` assets were gone by the time it ran. */
function readCounts(result: Record<string, unknown> | null) {
  const count = (key: string) => (typeof result?.[key] === "number" ? result[key] : 0);
  return { count: count("count"), skipped: count("skipped") };
}

export interface PrintLabelsButtonProps {
  assetIds: readonly string[];
  /** The idle button's text. */
  label: string;
}

/** Prints the assets' QR labels as one PDF: a job, then its file. Keep it mounted while the
 * viewer may print, so a running job shows its progress whatever becomes of the selection; it is
 * hidden with neither. */
export function PrintLabelsButton({ assetIds, label }: PrintLabelsButtonProps) {
  const t = useTranslations("inventory.assets.labels");
  const { run, isBusy, isStalled, progress } = useJobFileDownload<readonly string[]>({
    module: INVENTORY_QUERY_MODULE,
    start: (ids) => Services.assets.triggerLabelPrint(ids),
    filename: () => ASSET_LABELS_FILENAME,
    fetchDownloadUrl: ({ jobId }) => Services.assets.fetchLabelSheetUrl(jobId),
    messages: {
      startFailed: t("startFailed"),
      downloadFailed: t("downloadFailed"),
      timedOut: t("timedOut"),
      failed: t("failed"),
      success: (result) => {
        const counts = readCounts(result);
        return t(counts.skipped > 0 ? "doneSkipped" : "done", counts);
      },
    },
  });

  if (assetIds.length === 0 && !isBusy && !isStalled) return null;

  return (
    <Button
      variant="outline"
      disabled={isBusy || (!isStalled && assetIds.length > LABELS_MAX)}
      onClick={() => {
        run(assetIds);
      }}
    >
      <Printer aria-hidden="true" />
      {isBusy ? t("printing", { progress }) : isStalled ? t("checkStatus") : label}
    </Button>
  );
}
