"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";
import { Printer } from "lucide-react";

import { COPY_LABELS_MAX } from "@/services/modules/library/copies/copies-constant";
import type { CopyLabels } from "./use-copy-labels";

/** How many copies are picked for labels, with Print and Clear. More than one request takes is
 * held back here. The count's live region is always there, so each change is announced. */
export function CopyLabelsBar({ labels }: { labels: CopyLabels }) {
  const t = useTranslations("library.labels");
  const count = labels.selected.size;

  function printLabel() {
    if (labels.isBusy) return t("printing");
    return t(labels.isStalled ? "checkStatus" : "print");
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <p role="status" className="text-sm text-foreground">
          {count > 0 ? t("selected", { count }) : ""}
        </p>
        {count > 0 && (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={labels.isBusy || labels.isOverLimit}
              onClick={labels.print}
            >
              <Printer aria-hidden="true" />
              {printLabel()}
            </Button>
            <Button variant="ghost" size="sm" onClick={labels.clear}>
              {t("clear")}
            </Button>
          </>
        )}
      </div>
      {labels.isOverLimit && (
        <Alert variant="warning">
          <AlertDescription>
            {t("overLimit", { limit: COPY_LABELS_MAX, extra: count - COPY_LABELS_MAX })}
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
