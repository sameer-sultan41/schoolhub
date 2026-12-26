"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { inOrder } from "@/lib/reorder";
import { Services, type RouteStopRecord } from "@/services";
import { ROUTE_STOPS_RESOURCE } from "@/services/modules/transport/route-stops/route-stops-constant";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

/**
 * A route's stops and their reorder. A reorder shows at once and sends every stop id in the new
 * order; the server's answer replaces the list, and a refusal puts the previous order back and
 * says why. Either way the list is then read again (TanStack's optimistic-update pattern, as the
 * website gallery does).
 */
export function useRouteStops(routeId: string) {
  const t = useTranslations("transport.stops");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const queryKey = queryKeys.list(TRANSPORT_QUERY_MODULE, ROUTE_STOPS_RESOURCE, { routeId });
  const [reorderError, setReorderError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const query = useQuery({
    queryKey,
    queryFn: () => Services.routeStops.fetchRouteStops(routeId),
  });

  const reorder = useMutation({
    mutationFn: (ids: string[]) => Services.routeStops.reorderRouteStops(routeId, ids),
    onMutate: async (ids) => {
      setReorderError(null);
      setAnnouncement("");
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<RouteStopRecord[]>(queryKey);
      if (previous) queryClient.setQueryData(queryKey, inOrder(previous, ids));
      return { previous };
    },
    onSuccess: (stops) => {
      queryClient.setQueryData(queryKey, stops);
      setAnnouncement(t("reordered"));
    },
    onError: (error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
      setReorderError(
        transportRefusal(error) ??
          resolveErrorMessage(
            foldUnknownFieldErrors(error),
            tErrors,
            tCommon("submitFailed"),
            NON_FIELD,
          ),
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  return {
    query,
    stops: query.data ?? [],
    reorder: (ids: string[]) => {
      reorder.mutate(ids);
    },
    isReordering: reorder.isPending,
    reorderError,
    announcement,
  };
}
