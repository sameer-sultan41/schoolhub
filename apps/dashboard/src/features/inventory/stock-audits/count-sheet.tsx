"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, AlertDescription, Button, Card } from "@schoolhub/ui";

import { SearchInput } from "@/components/search-input";
import type { InventoryStockAuditItemRecord } from "@/services";
import { COUNT_SHEET_PAGE_SIZE } from "@/services/modules/inventory/stock-audits/stock-audits-constant";
import {
  isCountConflict,
  isCountInvalid,
} from "@/services/modules/inventory/stock-audits/stock-audits-helper";
import { CountRow } from "./count-row";
import type { useCountSheet } from "./use-count-sheet";

export interface CountSheetProps {
  items: readonly InventoryStockAuditItemRecord[];
  isTruncated: boolean;
  /** The open count's state; left out for a viewer who can only read it. */
  sheet?: ReturnType<typeof useCountSheet>;
}

/** Whether the save waits for this line: refused, malformed, or stored otherwise since. */
function needsAttention(
  item: InventoryStockAuditItemRecord,
  sheet: ReturnType<typeof useCountSheet>,
) {
  const edit = sheet.edits[item.stock_item_id];
  return (
    sheet.lineErrors[item.stock_item_id] !== undefined ||
    isCountInvalid(edit?.value ?? "") ||
    isCountConflict(item, edit)
  );
}

/**
 * The items of a count with what was counted of each, as a list that fits a phone. Search and
 * "only uncounted" work on the lines already read, and hide none that holds up the save.
 */
export function CountSheet({ items, isTruncated, sheet }: CountSheetProps) {
  const t = useTranslations("inventory.stockAudits.sheet");
  const tCommon = useTranslations("common");
  const [search, setSearch] = useState("");
  const [onlyUncounted, setOnlyUncounted] = useState(false);
  const [page, setPage] = useState(1);

  const needle = search.trim().toLowerCase();
  const shown = items.filter((item) => {
    if (sheet && needsAttention(item, sheet)) return true;
    if (onlyUncounted && item.counted_quantity !== null) return false;
    return `${item.stock_item_name} ${item.sku}`.toLowerCase().includes(needle);
  });
  const pages = Math.max(1, Math.ceil(shown.length / COUNT_SHEET_PAGE_SIZE));
  // Saving under "only uncounted" shortens the list, so the page may be past its end.
  const current = Math.min(page, pages);
  const start = (current - 1) * COUNT_SHEET_PAGE_SIZE;

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput
          value={search}
          onChange={(value) => {
            setSearch(value);
            setPage(1);
          }}
          ariaLabel={t("search")}
          placeholder={t("searchPlaceholder")}
          clearLabel={t("clearSearch")}
        />
        <Button
          type="button"
          variant={onlyUncounted ? "primary" : "outline"}
          aria-pressed={onlyUncounted}
          onClick={() => {
            setOnlyUncounted(!onlyUncounted);
            setPage(1);
          }}
        >
          {t("onlyUncounted")}
        </Button>
      </div>
      {isTruncated && (
        <Alert variant="warning" appearance="light" className="m-4">
          <AlertDescription>{t("truncated", { count: items.length })}</AlertDescription>
        </Alert>
      )}
      {shown.length === 0 ? (
        <p className="p-6 text-sm text-muted-foreground">{t("noMatches")}</p>
      ) : (
        <ul aria-label={t("title")} className="divide-y divide-border">
          {shown.slice(start, start + COUNT_SHEET_PAGE_SIZE).map((item) => (
            <CountRow key={item.stock_item_id} item={item} sheet={sheet} />
          ))}
        </ul>
      )}
      {pages > 1 && (
        <nav
          aria-label={tCommon("pagination")}
          className="flex items-center justify-between gap-3 border-t border-border p-4"
        >
          <Button
            type="button"
            variant="outline"
            disabled={current === 1}
            onClick={() => {
              setPage(current - 1);
            }}
          >
            {tCommon("previous")}
          </Button>
          <span className="text-sm text-muted-foreground">
            {tCommon("pageOf", { page: current, pages })}
          </span>
          <Button
            type="button"
            variant="outline"
            disabled={current === pages}
            onClick={() => {
              setPage(current + 1);
            }}
          >
            {tCommon("next")}
          </Button>
        </nav>
      )}
      {sheet && (
        <div className="sticky bottom-0 z-10 space-y-3 rounded-b-xl border-t border-border bg-card p-4">
          {sheet.isRestored && (
            <Alert variant="info" appearance="light">
              <AlertDescription>{t("restored")}</AlertDescription>
            </Alert>
          )}
          {sheet.error && (
            <Alert variant="destructive" appearance="light">
              <AlertDescription>{sheet.error}</AlertDescription>
            </Alert>
          )}
          <div className="flex items-center justify-between gap-3">
            <p role="status" className="text-sm text-muted-foreground">
              {t("unsavedCount", { count: sheet.unsaved.length })}
            </p>
            <Button
              type="button"
              size="lg"
              disabled={sheet.unsaved.length === 0}
              isLoading={sheet.isSaving}
              loadingLabel={tCommon("saving")}
              onClick={sheet.save}
            >
              {t("save")}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
