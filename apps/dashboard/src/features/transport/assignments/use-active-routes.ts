"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { ROUTES_OPTIONS_RESOURCE } from "@/services/modules/transport/routes/routes-constant";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

/** Every active route, for the rider list's filter and the ride forms. */
export function useActiveRoutes({
  enabled = true,
  refetchOnWindowFocus = false,
}: { enabled?: boolean; refetchOnWindowFocus?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.list(TRANSPORT_QUERY_MODULE, ROUTES_OPTIONS_RESOURCE),
    queryFn: () => Services.transportRoutes.fetchActiveRoutes(),
    enabled,
    refetchOnWindowFocus,
  });
}
