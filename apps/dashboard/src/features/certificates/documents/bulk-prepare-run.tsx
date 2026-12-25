"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";

import { PlainDialog } from "@/features/certificates/shared/plain-dialog";
import { toBulkGenerateResult } from "@/services/modules/certificate-documents/certificate-documents-helper";
import { BulkPrepareResult, type BulkSubject } from "./bulk-prepare-result";
import { useBulkPrepareWatch, type BulkPrepareWatch } from "./use-bulk-prepare-watch";

/** A bulk preparation the user started here. */
export interface StartedBulkPrepare {
  jobId: string;
  templateName: string;
  subject: BulkSubject;
  /** The names already known, by id: the people picked one by one. */
  names: ReadonlyMap<string, string>;
}

/**
 * One bulk preparation, from its start until it is dismissed. Its dialog can be closed at any
 * time: the job is still followed, and a notice above the list opens the dialog again.
 */
export function BulkPrepareRun({
  run,
  onDismiss,
}: {
  run: StartedBulkPrepare;
  onDismiss: () => void;
}) {
  const t = useTranslations("certificates.documents.bulkPrepare");
  const watch = useBulkPrepareWatch(run.jobId);
  const [isOpen, setIsOpen] = useState(true);

  if (isOpen) {
    return (
      <PlainDialog
        title={t("title")}
        onClose={() => {
          setIsOpen(false);
        }}
      >
        <BulkPrepareResult watch={watch} subject={run.subject} names={run.names} />
      </PlainDialog>
    );
  }

  return (
    <Alert variant="info" appearance="light" role="status">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-medium">{run.templateName}</p>
          <RunSummary watch={watch} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setIsOpen(true);
            }}
          >
            {t(watch.endedJob ? "showResult" : "showProgress")}
          </Button>
          {(watch.endedJob || watch.isPollRefused) && (
            <Button type="button" variant="outline" size="sm" onClick={onDismiss}>
              {t("dismiss")}
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  );
}

function RunSummary({ watch }: { watch: BulkPrepareWatch }) {
  const t = useTranslations("certificates.documents.bulkPrepare");
  const { endedJob, isPollRefused, isStalled } = watch;

  if (endedJob?.status === "failed") return <p>{t("failed")}</p>;
  if (endedJob) {
    const { generated, failures } = toBulkGenerateResult(endedJob.result);
    return (
      <>
        <p>{t("made", { count: generated })}</p>
        {failures.length > 0 && <p>{t("leftOut", { count: failures.length })}</p>}
      </>
    );
  }
  if (isPollRefused) return <p>{t("pollRefused")}</p>;
  return <p>{t(isStalled ? "stalled" : "background")}</p>;
}
