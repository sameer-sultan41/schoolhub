"use client";

import { useLocale, useTranslations } from "next-intl";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@schoolhub/ui";

import { Fact, FactCard } from "@/features/inventory/shared/fact";
import { useExpenseCategories } from "@/features/inventory/shared/use-expense-categories";
import { formatDecimal, formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { PurchaseOrderRecord } from "@/services";
import { orderLineName } from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import { OrderTotals } from "./order-totals";

/** What the order asks for, of whom and by when, with the server's own totals. */
export function OrderFacts({ order }: { order: PurchaseOrderRecord }) {
  const t = useTranslations("inventory.purchaseOrders");
  const locale = useLocale();
  const finance = useExpenseCategories();
  const date = (value: string | null) => (value ? formatDate(value, locale) : null);
  const category = finance.query.data?.find((item) => item.id === order.expense_category_id);

  return (
    <>
      <FactCard title={t("page.details")}>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-4 lg:grid-cols-4">
          <Fact label={t("form.supplier")} value={order.supplier_name} />
          <Fact label={t("form.campus")} value={order.campus_name} />
          <Fact label={t("form.expectedDate")} value={date(order.expected_date)} />
          <Fact label={t("page.submittedOn")} value={date(order.submitted_at)} />
          <Fact label={t("page.approvedOn")} value={date(order.approved_at)} />
          <Fact label={t("page.orderedOn")} value={date(order.order_date)} />
          {category && (
            <Fact label={t("category.label")} value={`${category.code} ${category.name}`} />
          )}
        </dl>
        {order.notes && (
          <dl>
            <Fact label={t("form.notes")} value={order.notes} />
          </dl>
        )}
      </FactCard>
      <FactCard title={t("lines.title")}>
        {order.lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("lines.empty")}</p>
        ) : (
          <Table>
            <caption className="sr-only">{t("lines.caption")}</caption>
            <TableHeader>
              <TableRow>
                <TableHead>{t("lines.item")}</TableHead>
                <TableHead>{t("lines.quantity")}</TableHead>
                <TableHead>{t("lines.unitPrice")}</TableHead>
                <TableHead>{t("lines.total")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {order.lines.map((line) => {
                const quantity = formatDecimal(locale, line.quantity);
                return (
                  <TableRow key={line.id}>
                    <TableCell className="min-w-40 whitespace-normal">
                      <span className="font-medium">{orderLineName(line)}</span>
                      {line.asset_category_name && (
                        <span className="block text-muted-foreground">
                          {line.asset_category_name}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {line.unit
                        ? t("lines.quantityUnit", { quantity, unit: line.unit })
                        : quantity}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatMoney(locale, line.unit_price)}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {formatMoney(locale, line.line_total)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        <OrderTotals
          totals={{ subtotal: order.subtotal, tax: order.tax_amount, total: order.total_amount }}
        />
      </FactCard>
    </>
  );
}
