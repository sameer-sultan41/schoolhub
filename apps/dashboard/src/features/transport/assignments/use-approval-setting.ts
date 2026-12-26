"use client";

import { useQuery } from "@tanstack/react-query";

import { TRANSPORT_SETTINGS_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  TRANSPORT_SETTINGS_ID,
  TRANSPORT_SETTINGS_RESOURCE,
} from "@/services/modules/transport/transport-settings/transport-settings-constant";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

/** Whether new rides need approval; `undefined` while loading, and for a viewer without
 * `transport.settings.view`. Shares the settings screen's cache entry. */
export function useApprovalSetting(): boolean | undefined {
  const { data: currentUser } = useCurrentUser();
  const settings = useQuery({
    queryKey: queryKeys.detail(
      TRANSPORT_QUERY_MODULE,
      TRANSPORT_SETTINGS_RESOURCE,
      TRANSPORT_SETTINGS_ID,
    ),
    queryFn: () => Services.transportSettings.fetchTransportSettings(),
    enabled: hasPermission(currentUser, TRANSPORT_SETTINGS_KEYS.view),
  });
  return settings.data?.require_approval;
}
