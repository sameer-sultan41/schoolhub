"use client";

import { useQuery } from "@tanstack/react-query";

import { VEHICLE_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { VEHICLES_ALL_RESOURCE } from "@/services/modules/transport/vehicles/vehicles-constant";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

/** Every vehicle, retired ones too, read only by a viewer who may see the fleet. */
export function useAllVehicles() {
  const { data: currentUser } = useCurrentUser();
  const canRead = hasPermission(currentUser, VEHICLE_KEYS.view);
  const query = useQuery({
    queryKey: queryKeys.list(TRANSPORT_QUERY_MODULE, VEHICLES_ALL_RESOURCE),
    queryFn: () => Services.vehicles.fetchAllVehicles(),
    enabled: canRead,
  });
  return {
    canRead,
    vehicles: query.data ?? [],
    isReady: query.data !== undefined,
    error: query.error,
  };
}
