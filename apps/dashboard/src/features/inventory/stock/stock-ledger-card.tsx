"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@schoolhub/ui";

import { STOCK_MOVEMENT_TYPE_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { ChildListCard } from "@/features/inventory/shared/child-list-card";
import { DEFAULT_LIST_PAGE_SIZE, EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDecimal } from "@/lib/format-decimal";
import { formatDateTime } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { STOCK_MOVEMENTS_RESOURCE } from "@/services/modules/inventory/stock-movements/stock-movements-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** `delta` with its sign: "+5" in, "-5" out. */
function signedQuantity(locale: string, delta: string): string {
  const formatted = formatDecimal(locale, delta);
  return delta.startsWith("-") ? formatted : `+${formatted}`;
}

/** Every movement of the item's stock, newest first, with the balance each one left. */
export function StockLedgerCard({ itemId }: { itemId: string }) {
  const t = useTranslations("inventory");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const params = { page, pageSize: DEFAULT_LIST_PAGE_SIZE, stockItemId: itemId };
  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, STOCK_MOVEMENTS_RESOURCE, params),
    queryFn: () => Services.stockMovements.fetchStockMovementPage(params),
    placeholderData: keepPreviousData,
  });

  return (
    <ChildListCard
      title={t("stock.ledger.title")}
      query={query}
      loadError={t("stock.ledger.loadError")}
      empty={t("stock.ledger.empty")}
      page={page}
      onPageChange={setPage}
    >
      {(items) => (
        <Table>
          <caption className="sr-only">{t("stock.ledger.title")}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>{t("stock.ledger.movedAt")}</TableHead>
              <TableHead>{t("stock.ledger.type")}</TableHead>
              <TableHead>{t("stock.ledger.quantity")}</TableHead>
              <TableHead>{t("stock.ledger.balance")}</TableHead>
              <TableHead>{t("stock.ledger.staff")}</TableHead>
              <TableHead>{t("stock.ledger.reference")}</TableHead>
              <TableHead>{t("stock.ledger.reason")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>{formatDateTime(item.moved_at, locale)}</TableCell>
                <TableCell>
                  {enumLabel(t, STOCK_MOVEMENT_TYPE_LABEL_KEY, item.movement_type)}
                </TableCell>
                <TableCell>
                  <bdi dir="ltr">{signedQuantity(locale, item.quantity_delta)}</bdi>
                </TableCell>
                <TableCell>{formatDecimal(locale, item.balance_after)}</TableCell>
                <TableCell>{item.issued_to_staff_name ?? EMPTY_VALUE}</TableCell>
                <TableCell>{item.reference || EMPTY_VALUE}</TableCell>
                <TableCell>{item.reason || EMPTY_VALUE}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ChildListCard>
  );
}
