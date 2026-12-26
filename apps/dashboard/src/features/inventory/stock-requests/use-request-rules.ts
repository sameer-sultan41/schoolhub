"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";

import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type StockRequestRecord } from "@/services";
import {
  INVENTORY_SETTINGS_ID,
  INVENTORY_SETTINGS_RESOURCE,
} from "@/services/modules/inventory/inventory-settings/inventory-settings-constant";
import { OWN_REQUESTER_RESOURCE } from "@/services/modules/inventory/stock-requests/stock-requests-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** Whether a request must be approved before it is issued. A viewer who cannot read the setting
 * is offered the issue, and the server refuses it where approval is needed. */
export function useNeedsApproval(): boolean {
  const { data: user } = useCurrentUser();
  const canRead = hasPermission(user, "inventory.setting.view");
  const settings = useQuery({
    queryKey: queryKeys.detail(
      INVENTORY_QUERY_MODULE,
      INVENTORY_SETTINGS_RESOURCE,
      INVENTORY_SETTINGS_ID,
    ),
    queryFn: () => Services.inventorySettings.fetchSettings(),
    enabled: canRead,
  });

  if (settings.data) return settings.data.stock_requests_need_approval;
  return canRead ? !settings.isError : user === undefined;
}

/**
 * Whether a request is the viewer's own, which they cannot decide. The API names the requester by
 * staff record and the signed-in user has none, so the viewer's comes from their own latest
 * request. While that loads every request counts as their own; if it fails the server decides.
 */
export function useIsOwnRequest(
  enabled: boolean,
): (request: Pick<StockRequestRecord, "requested_by_staff_id">) => boolean {
  const { data: staffId, isPending } = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, OWN_REQUESTER_RESOURCE, { mine: true }),
    queryFn: () => Services.stockRequests.fetchOwnRequesterId(),
    enabled,
  });
  return useCallback(
    (request) => isPending || request.requested_by_staff_id === staffId,
    [isPending, staffId],
  );
}
