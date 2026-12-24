"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import {
  Badge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@schoolhub/ui";

import {
  MAINTENANCE_STATUS_LABEL_KEY,
  MAINTENANCE_STATUS_VARIANT,
  MAINTENANCE_TYPE_LABEL_KEY,
} from "@/features/inventory/inventory-labels";
import { DEFAULT_LIST_PAGE_SIZE, EMPTY_VALUE } from "@/lib/constants";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { ASSET_MAINTENANCE_RESOURCE } from "@/services/modules/inventory/asset-maintenance/asset-maintenance-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { ChildListCard } from "./child-list-card";

/** The asset's repairs and services, newest first; its page mounts this only for
 * `inventory.maintenance.view`. */
export function AssetRepairsCard({ assetId }: { assetId: string }) {
  const t = useTranslations("inventory");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const params = { page, pageSize: DEFAULT_LIST_PAGE_SIZE, assetId };
  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, ASSET_MAINTENANCE_RESOURCE, params),
    queryFn: () => Services.assetMaintenance.fetchMaintenancePage(params),
    placeholderData: keepPreviousData,
  });

  return (
    <ChildListCard
      title={t("assets.repairs.title")}
      query={query}
      loadError={t("assets.repairs.loadError")}
      empty={t("assets.repairs.empty")}
      page={page}
      onPageChange={setPage}
    >
      {(items) => (
        <Table>
          <caption className="sr-only">{t("assets.repairs.title")}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>{t("assets.repairs.type")}</TableHead>
              <TableHead>{t("assets.repairs.status")}</TableHead>
              <TableHead>{t("assets.repairs.date")}</TableHead>
              <TableHead>{t("assets.repairs.details")}</TableHead>
              <TableHead>{t("assets.repairs.supplier")}</TableHead>
              <TableHead>{t("assets.repairs.cost")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => {
              // The day it was done, else the day it is due.
              const date = item.performed_on ?? item.scheduled_on;
              return (
                <TableRow key={item.id}>
                  <TableCell>
                    {enumLabel(t, MAINTENANCE_TYPE_LABEL_KEY, item.maintenance_type)}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={enumBadge(MAINTENANCE_STATUS_VARIANT, item.status, "secondary")}
                      appearance="light"
                    >
                      {enumLabel(t, MAINTENANCE_STATUS_LABEL_KEY, item.status)}
                    </Badge>
                  </TableCell>
                  <TableCell>{date ? formatDate(date, locale) : EMPTY_VALUE}</TableCell>
                  <TableCell className="min-w-48 whitespace-normal">
                    {item.fault_description || item.description || EMPTY_VALUE}
                  </TableCell>
                  <TableCell>{item.supplier_name || EMPTY_VALUE}</TableCell>
                  <TableCell className="tabular-nums">
                    {item.cost ? formatMoney(locale, item.cost) : EMPTY_VALUE}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </ChildListCard>
  );
}
