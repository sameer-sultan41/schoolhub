"use client";

import { useTranslations } from "next-intl";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@schoolhub/ui";

import { useQuantity } from "@/features/inventory/shared/use-quantity";
import type { StockRequestItemRecord } from "@/services";

/** What was asked for on each line, and how much of it was handed over. */
export function RequestLines({ items }: { items: readonly StockRequestItemRecord[] }) {
  const t = useTranslations("inventory.stockRequests.lines");
  const quantity = useQuantity();

  return (
    <Table>
      <caption className="sr-only">{t("title")}</caption>
      <TableHeader>
        <TableRow>
          <TableHead>{t("item")}</TableHead>
          <TableHead>{t("requested")}</TableHead>
          <TableHead>{t("issued")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((line) => (
          <TableRow key={line.item_id}>
            <TableCell className="break-words">{line.item_name}</TableCell>
            <TableCell>{quantity(line.quantity, line.unit)}</TableCell>
            <TableCell>{quantity(line.issued_quantity, line.unit)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
