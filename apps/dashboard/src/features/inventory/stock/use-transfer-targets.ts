"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";

import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses } from "@/hooks/use-reference-data";
import { formatDecimal } from "@/lib/format-decimal";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type StockItemRecord } from "@/services";
import { STOCK_TRANSFER_TARGETS_RESOURCE } from "@/services/modules/inventory/stock-items/stock-items-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** The items `item`'s stock can go to, each named by its campus and its balance there. The campus
 * is the only thing that tells them apart, so there are none until the campuses are read. */
export function useTransferTargets(item: StockItemRecord) {
  const t = useTranslations("inventory.stock");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const canReadCampuses = hasPermission(user, "school.campus.view");
  // The API refuses a transfer to a closed campus, so only the live ones are offered.
  const campuses = useCampuses({ isActive: true, enabled: canReadCampuses });
  const query = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, STOCK_TRANSFER_TARGETS_RESOURCE, {
      itemId: item.id,
      sku: item.sku,
      unit: item.unit,
    }),
    queryFn: () => Services.stockItems.fetchTransferTargets(item),
    enabled: Boolean(item.sku),
  });

  const campusNames = new Map(campuses.data?.map(({ id, name }) => [id, name]));
  const options = (query.data?.items ?? []).flatMap((target) => {
    const campus = campusNames.get(target.campus_id);
    if (campus === undefined) return [];
    const quantity = formatDecimal(locale, target.current_quantity);
    return [{ id: target.id, name: t("transfer.option", { campus, quantity, unit: target.unit }) }];
  });

  return { canReadCampuses, campuses, query, options };
}
