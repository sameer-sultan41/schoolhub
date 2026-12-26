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
  ASSET_CONDITION_LABEL_KEY,
  ASSIGNMENT_STATUS_LABEL_KEY,
  ASSIGNMENT_STATUS_VARIANT,
} from "@/features/inventory/inventory-labels";
import { ChildListCard } from "@/features/inventory/shared/child-list-card";
import { DEFAULT_LIST_PAGE_SIZE, EMPTY_VALUE } from "@/lib/constants";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { ASSET_ASSIGNMENTS_RESOURCE } from "@/services/modules/inventory/asset-assignments/asset-assignments-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** Everyone and every room that has held the asset, newest first. */
export function AssetCustodyCard({ assetId }: { assetId: string }) {
  const t = useTranslations("inventory");
  const locale = useLocale();
  const [page, setPage] = useState(1);
  const params = { page, pageSize: DEFAULT_LIST_PAGE_SIZE, assetId };
  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, ASSET_ASSIGNMENTS_RESOURCE, params),
    queryFn: () => Services.assetAssignments.fetchAssignmentPage(params),
    placeholderData: keepPreviousData,
  });
  const date = (value: string | null) => (value ? formatDate(value, locale) : EMPTY_VALUE);

  return (
    <ChildListCard
      title={t("assets.custody.title")}
      query={query}
      loadError={t("assets.custody.loadError")}
      empty={t("assets.custody.empty")}
      page={page}
      onPageChange={setPage}
    >
      {(items) => (
        <Table>
          <caption className="sr-only">{t("assets.custody.title")}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>{t("assets.custody.holder")}</TableHead>
              <TableHead>{t("assets.custody.status")}</TableHead>
              <TableHead>{t("assets.custody.assignedOn")}</TableHead>
              <TableHead>{t("assets.custody.dueBackOn")}</TableHead>
              <TableHead>{t("assets.custody.returnedOn")}</TableHead>
              <TableHead>{t("assets.custody.condition")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>{item.holder_name}</TableCell>
                <TableCell>
                  <Badge
                    variant={enumBadge(ASSIGNMENT_STATUS_VARIANT, item.status, "secondary")}
                    appearance="light"
                  >
                    {enumLabel(t, ASSIGNMENT_STATUS_LABEL_KEY, item.status)}
                  </Badge>
                </TableCell>
                <TableCell>{date(item.assigned_on)}</TableCell>
                <TableCell>{date(item.due_back_on)}</TableCell>
                <TableCell>{date(item.returned_on)}</TableCell>
                <TableCell>
                  {item.condition_on_return
                    ? enumLabel(t, ASSET_CONDITION_LABEL_KEY, item.condition_on_return)
                    : EMPTY_VALUE}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ChildListCard>
  );
}
