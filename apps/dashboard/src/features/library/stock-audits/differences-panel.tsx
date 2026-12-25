"use client";

import { useTranslations } from "next-intl";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  cn,
  EmptyState,
  Pagination,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@schoolhub/ui";
import { PackageCheck } from "lucide-react";

import { DASHBOARD_DATA_GRID_LABELS as LABELS } from "@/app/(app)/shell/data-grid-labels";
import { LoadErrorCard } from "@/components/load-error-card";
import { enumLabel } from "@/lib/enum-label";
import { resolveErrorMessage } from "@/lib/error-message";
import type { StockAuditCopyRecord } from "@/services";
import { STOCK_AUDIT_DIFFERENCES } from "@/services/modules/library/stock-audits/stock-audits-constant";
import { DifferenceItem } from "./difference-item";
import { DIFFERENCE_HINT_KEY, DIFFERENCE_LABEL_KEY } from "./stock-audit-labels";
import type { AuditDifferences } from "./use-audit-differences";
import type { MissingMarks } from "./use-missing-marks";

export interface DifferencesPanelProps {
  differences: AuditDifferences;
  /** The choice for each missing copy, while the viewer may close the audit. */
  marks?: MissingMarks;
  /** After a choice: gives the scan field the focus back. */
  onMarked?: () => void;
}

/** The copies an audit found missing, out of place or on loan, one list at a time. */
export function DifferencesPanel({ differences, marks, onMarked }: DifferencesPanelProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { query, kind, copies, counts, pageCount, pageIndex, isStalePage } = differences;

  function list(rows: StockAuditCopyRecord[]) {
    if (rows.length === 0) {
      return (
        <EmptyState
          icon={PackageCheck}
          title={t("stockAudits.differences.emptyTitle")}
          description={t("stockAudits.differences.emptyDescription")}
        />
      );
    }
    return (
      <ul
        aria-label={enumLabel(t, DIFFERENCE_LABEL_KEY, kind)}
        className={cn("flex flex-col gap-3 transition-opacity", query.isFetching && "opacity-50")}
      >
        {rows.map((copy) => (
          <DifferenceItem
            key={copy.id}
            copy={copy}
            marks={kind === "missing" ? marks : undefined}
            onMarked={onMarked}
          />
        ))}
      </ul>
    );
  }

  function body() {
    if (query.isError && !isStalePage) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(
            query.error,
            tErrors,
            t("stockAudits.differences.loadError"),
          )}
          onRetry={() => {
            void query.refetch();
          }}
        />
      );
    }
    if (copies === null) {
      return (
        <div role="status" aria-busy="true">
          <span className="sr-only">{tCommon("loading")}</span>
          <Skeleton className="h-40 w-full" />
        </div>
      );
    }
    return (
      <>
        {list(copies)}
        {pageCount > 1 && (
          <Pagination
            page={pageIndex + 1}
            totalPages={pageCount}
            onPageChange={(page) => {
              differences.setPageIndex(page - 1);
            }}
            label={LABELS.paginationNav}
            previousLabel={LABELS.previousPage}
            nextLabel={LABELS.nextPage}
            goToPageLabel={LABELS.goToPage}
            morePagesLabel={LABELS.morePages}
          />
        )}
      </>
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-col items-start gap-3 py-4">
        <CardTitle>{t("stockAudits.differences.title")}</CardTitle>
        <Tabs value={kind} onValueChange={differences.setKind}>
          <TabsList
            variant="line"
            aria-label={t("stockAudits.differences.tabsLabel")}
            className="flex-wrap"
          >
            {STOCK_AUDIT_DIFFERENCES.map((item) => (
              <TabsTrigger key={item} value={item}>
                {counts
                  ? t("stockAudits.differences.tab", {
                      name: enumLabel(t, DIFFERENCE_LABEL_KEY, item),
                      count: counts[item],
                    })
                  : enumLabel(t, DIFFERENCE_LABEL_KEY, item)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{enumLabel(t, DIFFERENCE_HINT_KEY, kind)}</p>
        {body()}
      </CardContent>
    </Card>
  );
}
