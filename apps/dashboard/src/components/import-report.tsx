"use client";

import { useTranslations } from "next-intl";
import { Badge, Button } from "@schoolhub/ui";
import { Download } from "lucide-react";

import { ImportRowsTable } from "@/components/import-rows-table";
import { toCsvBlob } from "@/lib/csv";
import { NON_FIELD } from "@/lib/error-message";
import { saveBlob } from "@/lib/helpers";
import type { ImportJobResult, ImportRowError } from "@/services/modules/jobs/jobs-service";

/** Rows shown per list; the download has the others. */
const ROWS_SHOWN = 100;
const REPORT_FILENAME = "import-report.csv";

/** What a finished import, or a check of one, found. */
export function ImportReport({
  result,
  detailed,
  partialNote,
}: {
  result: ImportJobResult;
  /** The report of an import that checks first: titled lists, cut short, with a download. */
  detailed: boolean;
  partialNote?: string;
}) {
  const t = useTranslations("bulkImport");
  const skippedRows = result.skipped_rows ?? [];
  const notes = result.notes ?? [];
  const limit = detailed ? ROWS_SHOWN : undefined;
  const isCheck = result.check_only === true;
  // The API cuts each list too, and sends how many there were.
  const areProblemsCut = (result.errors_total ?? 0) > result.errors.length;
  const isCut =
    areProblemsCut ||
    (result.notes_total ?? 0) > notes.length ||
    (detailed && (result.skipped ?? 0) > skippedRows.length);

  function download() {
    const lines = (list: string, rows: readonly ImportRowError[]) =>
      rows.map((row) => [
        row.row,
        list,
        row.field === NON_FIELD ? t("errorTable.wholeRow") : row.field,
        row.issue,
      ]);
    const heading = [
      t("errorTable.row"),
      t("errorTable.list"),
      t("errorTable.field"),
      t("errorTable.issue"),
    ];
    saveBlob(
      toCsvBlob([
        heading,
        ...lines(t("problemsTitle"), result.errors),
        ...lines(t("notesTitle"), notes),
        ...lines(t("skippedTitle"), skippedRows),
      ]),
      REPORT_FILENAME,
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Badge variant="success">
          {t(isCheck ? "summaryReady" : "summarySucceeded", { count: result.succeeded })}
        </Badge>
        {result.failed > 0 ? (
          <Badge variant="destructive">
            {t(isCheck ? "summaryProblems" : "summaryFailed", { count: result.failed })}
          </Badge>
        ) : null}
        {result.skipped ? (
          <Badge variant="secondary">{t("summarySkipped", { count: result.skipped })}</Badge>
        ) : null}
      </div>
      {partialNote && result.succeeded > 0 && result.failed > 0 ? (
        <p className="text-sm text-muted-foreground">{partialNote}</p>
      ) : null}
      {result.guardians_created !== undefined && result.guardians_linked !== undefined ? (
        <p className="text-sm text-muted-foreground">
          {t(isCheck ? "guardiansPlanned" : "guardiansSaved", {
            created: result.guardians_created,
            linked: result.guardians_linked,
          })}
        </p>
      ) : null}
      {detailed && result.errors.length > 0 ? <ListTitle>{t("problemsTitle")}</ListTitle> : null}
      <ImportRowsTable rows={result.errors} limit={limit} />
      {notes.length > 0 ? (
        <div className="space-y-1.5">
          <ListTitle>{t("notesTitle")}</ListTitle>
          <ImportRowsTable rows={notes} limit={limit} />
        </div>
      ) : null}
      {skippedRows.length > 0 ? (
        <div className="space-y-1.5">
          <ListTitle>{t("skippedTitle")}</ListTitle>
          <ImportRowsTable rows={skippedRows} limit={limit} />
        </div>
      ) : null}
      {isCut ? <p className="text-sm text-muted-foreground">{t("listsCut")}</p> : null}
      {areProblemsCut ? <p className="text-sm text-muted-foreground">{t("problemsCut")}</p> : null}
      {detailed && result.errors.length + notes.length + skippedRows.length > 0 ? (
        <Button variant="outline" size="sm" onClick={download}>
          <Download aria-hidden="true" />
          {t("downloadReport")}
        </Button>
      ) : null}
    </div>
  );
}

function ListTitle({ children }: { children: string }) {
  return <p className="text-sm font-medium text-foreground">{children}</p>;
}
