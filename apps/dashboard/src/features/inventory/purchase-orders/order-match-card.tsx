"use client";

import { useLocale, useTranslations } from "next-intl";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@schoolhub/ui";

import { Fact, FactCard } from "@/features/inventory/shared/fact";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { formatDecimal, formatMoney } from "@/lib/format-decimal";
import type { PurchaseOrderMatch } from "@/services";
import { orderLineName } from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import { useOrderMatch } from "./use-order-match";

function MatchFigures({ match }: { match: PurchaseOrderMatch }) {
  const t = useTranslations("inventory.purchaseOrders.match");
  const locale = useLocale();
  const totals = [
    { label: "ordered", value: match.ordered },
    { label: "received", value: match.received },
    { label: "billed", value: match.billed },
    { label: "billedTax", value: match.billed_tax },
    { label: "notBilled", value: match.received_not_billed },
  ] as const;

  return (
    <>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4 lg:grid-cols-5">
        {totals.map(({ label, value }) => (
          <Fact key={label} label={t(label)} value={formatMoney(locale, value)} />
        ))}
      </dl>
      <Table>
        <caption className="sr-only">{t("title")}</caption>
        <TableHeader>
          <TableRow>
            <TableHead>{t("item")}</TableHead>
            <TableHead>{t("orderedQuantity")}</TableHead>
            <TableHead>{t("receivedQuantity")}</TableHead>
            <TableHead>{t("remainingQuantity")}</TableHead>
            <TableHead>{t("receivedValue")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {match.lines.map((line) => (
            <TableRow key={line.line_id}>
              <TableCell className="min-w-40 whitespace-normal">{orderLineName(line)}</TableCell>
              <TableCell className="tabular-nums">
                {formatDecimal(locale, line.ordered_quantity)}
              </TableCell>
              <TableCell className="tabular-nums">
                {formatDecimal(locale, line.received_quantity)}
              </TableCell>
              <TableCell className="tabular-nums">
                {formatDecimal(locale, line.remaining_quantity)}
              </TableCell>
              <TableCell className="tabular-nums">
                {formatMoney(locale, line.received_value)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

/** Ordered against received against billed, before tax. */
export function OrderMatchCard({ orderId }: { orderId: string }) {
  const t = useTranslations("inventory.purchaseOrders.match");
  const query = useOrderMatch(orderId);

  return (
    <FactCard title={t("title")}>
      {query.data ? (
        <MatchFigures match={query.data} />
      ) : (
        <LookupGate canRead noAccess="" loadError={t("loadError")} query={query}>
          {null}
        </LookupGate>
      )}
    </FactCard>
  );
}
