"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@schoolhub/ui";

import { ChildListCard } from "@/features/inventory/shared/child-list-card";
import { DEFAULT_LIST_PAGE_SIZE, EMPTY_VALUE } from "@/lib/constants";
import { formatDecimal } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { PURCHASE_RECEIPTS_RESOURCE } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import { orderLineName } from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** The order's deliveries, newest first, with what each one brought. */
export function OrderReceiptsCard({ orderId }: { orderId: string }) {
  const t = useTranslations("inventory.purchaseOrders.receipts");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const params = { page, pageSize: DEFAULT_LIST_PAGE_SIZE };
  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, PURCHASE_RECEIPTS_RESOURCE, {
      orderId,
      ...params,
    }),
    queryFn: () => Services.purchaseOrders.fetchReceiptPage(orderId, params),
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
              <TableHead>{t("deliveryNoteNo")}</TableHead>
              <TableHead>{t("items")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((receipt) => (
              <TableRow key={receipt.id}>
                <TableCell>{formatDate(receipt.received_on, locale)}</TableCell>
                <TableCell>{receipt.delivery_note_no || EMPTY_VALUE}</TableCell>
                <TableCell className="min-w-48 whitespace-normal">
                  <ul>
                    {receipt.lines.map((line) => {
                      const values = {
                        name: orderLineName(line),
                        quantity: formatDecimal(locale, line.quantity),
                      };
                      return (
                        <li key={line.id}>
                          {line.unit
                            ? t("lineUnit", { ...values, unit: line.unit })
                            : t("line", values)}
                        </li>
                      );
                    })}
                  </ul>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ChildListCard>
  );
}
