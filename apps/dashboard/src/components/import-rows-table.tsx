"use client";

import { useTranslations } from "next-intl";
import { cn, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@schoolhub/ui";

import { NON_FIELD } from "@/lib/error-message";
import type { ImportRowError } from "@/services/modules/jobs/jobs-service";

/** Rows of an import's report, each with its column and reason; nothing for no rows. */
export function ImportRowsTable({
  rows,
  limit,
}: {
  rows: readonly ImportRowError[];
  /** Shows only this many, with a line saying so. Its caller then scrolls and offers the rest. */
  limit?: number;
}) {
  const t = useTranslations("bulkImport");
  if (rows.length === 0) return null;
  const shown = rows.slice(0, limit);
  return (
    <div className="space-y-1.5">
      {/* `max-h-[40vh] overflow-y-auto` alongside the horizontal scroll: a long list (one row per
          bad import row) would otherwise grow the dialog unbounded, and the dialog's
          max-h-[90vh]/overflow-hidden safety net would silently clip its tail. */}
      <div className={cn("overflow-x-auto", limit === undefined && "max-h-[40vh] overflow-y-auto")}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("errorTable.row")}</TableHead>
              <TableHead>{t("errorTable.field")}</TableHead>
              <TableHead>{t("errorTable.issue")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row, index) => (
              <TableRow key={`${row.row}-${index}`}>
                <TableCell className="tabular-nums">{row.row}</TableCell>
                <TableCell>
                  {row.field === NON_FIELD ? t("errorTable.wholeRow") : row.field}
                </TableCell>
                <TableCell>{row.issue}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {shown.length < rows.length ? (
        <p className="text-sm text-muted-foreground">
          {t("moreRows", { count: rows.length - shown.length })}
        </p>
      ) : null}
    </div>
  );
}
