"use client";

import { useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import {
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { MAINTENANCE_TYPE_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { MaintenanceFormDialog } from "@/features/inventory/maintenance/maintenance-form-dialog";
import { MaintenanceStatusBadge } from "@/features/inventory/maintenance/maintenance-status-badge";
import { ChildListCard } from "@/features/inventory/shared/child-list-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { DEFAULT_LIST_PAGE_SIZE, EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type AssetRecord } from "@/services";
import { ASSET_MAINTENANCE_RESOURCE } from "@/services/modules/inventory/asset-maintenance/asset-maintenance-constant";
import { isAssetGone } from "@/services/modules/inventory/assets/assets-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** The asset's repairs and services, newest first, each linked to its record, and "Schedule
 * maintenance"; its page mounts this only for `inventory.maintenance.view`. */
export function AssetRepairsCard({ asset }: { asset: AssetRecord }) {
  const t = useTranslations("inventory");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const [page, setPage] = useState(1);
  const [isScheduling, setIsScheduling] = useState(false);
  const canSchedule =
    hasPermission(user, "inventory.maintenance.create") && !isAssetGone(asset.status);
  const params = { page, pageSize: DEFAULT_LIST_PAGE_SIZE, assetId: asset.id };
  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, ASSET_MAINTENANCE_RESOURCE, params),
    queryFn: () => Services.assetMaintenance.fetchMaintenancePage(params),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <ChildListCard
        title={t("assets.repairs.title")}
        query={query}
        loadError={t("assets.repairs.loadError")}
        empty={t("assets.repairs.empty")}
        action={
          canSchedule && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setIsScheduling(true);
              }}
            >
              {t("maintenance.actions.schedule")}
            </Button>
          )
        }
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
                      <Link
                        href={Paths.INVENTORY_MAINTENANCE_RECORD(item.id)}
                        className="font-medium text-primary hover:underline"
                      >
                        {enumLabel(t, MAINTENANCE_TYPE_LABEL_KEY, item.maintenance_type)}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <MaintenanceStatusBadge status={item.status} />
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
      {isScheduling && (
        <MaintenanceFormDialog
          asset={{ id: asset.id, label: `${asset.asset_tag ?? ""} ${asset.name}`.trim() }}
          onOpenChange={setIsScheduling}
        />
      )}
    </>
  );
}
