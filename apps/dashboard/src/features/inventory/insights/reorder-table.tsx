"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { useCurrentUser } from "@/hooks/use-current-user";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDecimal } from "@/lib/format-decimal";
import { hasPermission } from "@/lib/permissions";
import type { ReorderInsight } from "@/services";
import { REORDER_RULE } from "@/services/modules/inventory/inventory-insights/inventory-insights-constant";

/** `average_daily_use` carries four decimals: a slow item's use is a small fraction a day. */
const DAILY_USE_DIGITS = 4;

/** The stock items, soonest to run out first, each with the figures behind its suggestion. */
export function ReorderTable({ items }: { items: readonly ReorderInsight[] }) {
  const t = useTranslations("inventory.insights.reorder");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const canOpenItem = hasPermission(user, "inventory.stock-item.view");
  const decimal = (value: string) => formatDecimal(locale, value);

  function daysLeft(item: ReorderInsight): string {
    if (item.insufficient_history) return t("notEnoughHistory", { days: item.history_days });
    if (item.days_until_empty === null) return t("noUse");
    return decimal(item.days_until_empty);
  }

  return (
    <Table>
      <caption className="sr-only">{t("title")}</caption>
      <TableHeader>
        <TableRow>
          <TableHead>{t("columns.item")}</TableHead>
          <TableHead>{t("columns.campus")}</TableHead>
          <TableHead>{t("columns.inStock")}</TableHead>
          <TableHead>{t("columns.reorderLevel")}</TableHead>
          <TableHead>{t("columns.onOrder")}</TableHead>
          <TableHead>{t("columns.used", { days: REORDER_RULE.windowDays })}</TableHead>
          <TableHead>{t("columns.dailyUse")}</TableHead>
          <TableHead>{t("columns.daysLeft")}</TableHead>
          <TableHead>{t("columns.suggested")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.stock_item_id}>
            <TableCell>
              {canOpenItem ? (
                <Link
                  href={Paths.INVENTORY_STOCK_ITEM(item.stock_item_id)}
                  className="font-medium text-primary hover:underline"
                >
                  {item.name}
                </Link>
              ) : (
                <span className="font-medium">{item.name}</span>
              )}
              <bdi className="block text-xs text-muted-foreground">{item.sku}</bdi>
            </TableCell>
            <TableCell>{item.campus}</TableCell>
            <TableCell className="tabular-nums">
              {`${decimal(item.current_quantity)} ${item.unit}`}
            </TableCell>
            <TableCell className="tabular-nums">{decimal(item.reorder_level)}</TableCell>
            <TableCell className="tabular-nums">{decimal(item.on_order)}</TableCell>
            <TableCell className="tabular-nums">{decimal(item.net_use)}</TableCell>
            <TableCell className="tabular-nums">
              {item.average_daily_use === null
                ? EMPTY_VALUE
                : t("dailyUse", {
                    use: formatDecimal(locale, item.average_daily_use, DAILY_USE_DIGITS),
                    days: item.history_days,
                  })}
            </TableCell>
            <TableCell className="tabular-nums">{daysLeft(item)}</TableCell>
            <TableCell className="font-medium tabular-nums">
              {item.suggested_quantity === null
                ? EMPTY_VALUE
                : `${item.suggested_quantity.toLocaleString(locale)} ${item.unit}`}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
