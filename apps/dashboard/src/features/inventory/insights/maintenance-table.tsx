"use client";

import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { useCurrentUser } from "@/hooks/use-current-user";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { hasPermission } from "@/lib/permissions";
import type { MaintenanceInsight } from "@/services";
import { MAINTENANCE_RULE } from "@/services/modules/inventory/inventory-insights/inventory-insights-constant";
import { MAINTENANCE_RULE_LABEL_KEY } from "./insight-labels";

/** The assets that match a repair rule, each with the figures behind it. */
export function MaintenanceTable({ items }: { items: readonly MaintenanceInsight[] }) {
  const t = useTranslations("inventory");
  const locale = useLocale();
  const format = useFormatter();
  const { data: user } = useCurrentUser();
  const canOpenAsset = hasPermission(user, "inventory.asset.view");

  return (
    <Table>
      <caption className="sr-only">{t("insights.maintenance.title")}</caption>
      <TableHeader>
        <TableRow>
          <TableHead>{t("insights.maintenance.columns.asset")}</TableHead>
          <TableHead>{t("insights.maintenance.columns.campus")}</TableHead>
          <TableHead>{t("insights.maintenance.columns.why")}</TableHead>
          <TableHead>
            {t("insights.maintenance.columns.repairs", { months: MAINTENANCE_RULE.months })}
          </TableHead>
          <TableHead>{t("insights.maintenance.columns.repairCost")}</TableHead>
          <TableHead>{t("insights.maintenance.columns.purchaseCost")}</TableHead>
          <TableHead>{t("insights.maintenance.columns.share")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <TableRow key={item.asset_id}>
            <TableCell>
              {canOpenAsset ? (
                <Link
                  href={Paths.INVENTORY_ASSET(item.asset_id)}
                  className="font-medium text-primary hover:underline"
                >
                  <bdi>{item.asset_tag}</bdi>
                </Link>
              ) : (
                <bdi className="font-medium">{item.asset_tag}</bdi>
              )}
              <span className="block text-xs text-muted-foreground">{item.name}</span>
            </TableCell>
            <TableCell>{item.campus}</TableCell>
            <TableCell className="min-w-48 whitespace-normal">
              <ul>
                {item.matched_rules.map((rule) => (
                  <li key={rule}>{enumLabel(t, MAINTENANCE_RULE_LABEL_KEY, rule)}</li>
                ))}
              </ul>
            </TableCell>
            <TableCell className="tabular-nums">
              {item.repair_count.toLocaleString(locale)}
            </TableCell>
            <TableCell className="tabular-nums">{formatMoney(locale, item.repair_cost)}</TableCell>
            <TableCell className="tabular-nums">
              {item.purchase_cost === null ? EMPTY_VALUE : formatMoney(locale, item.purchase_cost)}
            </TableCell>
            <TableCell className="tabular-nums">
              {item.repair_cost_ratio === null
                ? EMPTY_VALUE
                : // One decimal, so 50.4% doesn't read as the 50% the rule needs exceeded.
                  format.number(Number(item.repair_cost_ratio), {
                    style: "percent",
                    maximumFractionDigits: 1,
                  })}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
