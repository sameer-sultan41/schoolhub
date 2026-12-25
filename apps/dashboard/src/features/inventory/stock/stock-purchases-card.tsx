"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@schoolhub/ui";

import { ChildListCard } from "@/features/inventory/shared/child-list-card";
import { DEFAULT_LIST_PAGE_SIZE } from "@/lib/constants";
import { formatDecimal, formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { STOCK_PURCHASES_RESOURCE } from "@/services/modules/inventory/stock-items/stock-items-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** What was received of the item on purchase orders, newest first. */
export function StockPurchasesCard({ itemId }: { itemId: string }) {
  const t = useTranslations("inventory.stock.purchases");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const params = { page, pageSize: DEFAULT_LIST_PAGE_SIZE };
  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, STOCK_PURCHASES_RESOURCE, {
      ...params,
      itemId,
    }),
    queryFn: () => Services.stockItems.fetchStockPurchasePage(itemId, params),
    placeholderData: keepPreviousData,
  });

  return (
    <ChildListCard
      title={t("title")}
      query={query}
      loadError={t("loadError")}
      empty={t("empty")}
      page={page}
      onPageChange={setPage}
    >
      {(items) => (
        <Table>
          <caption className="sr-only">{t("title")}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>{t("receivedOn")}</TableHead>
              <TableHead>{t("supplier")}</TableHead>
              <TableHead>{t("quantity")}</TableHead>
              <TableHead>{t("unitPrice")}</TableHead>
              <TableHead>{t("order")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>{formatDate(item.received_on, locale)}</TableCell>
                <TableCell>{item.supplier_name}</TableCell>
                <TableCell>{formatDecimal(locale, item.quantity)}</TableCell>
                <TableCell>{formatMoney(locale, item.unit_price)}</TableCell>
                <TableCell>
                  <bdi>{item.po_no}</bdi>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ChildListCard>
  );
}
