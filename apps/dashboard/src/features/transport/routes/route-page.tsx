"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, EmptyState, Skeleton } from "@schoolhub/ui";
import { Route as RouteIcon } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { Paths } from "@/config/paths";
import { ROUTE_KEYS } from "@/features/transport/transport-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import { ROUTE_DETAIL_RESOURCE } from "@/services/modules/transport/routes/routes-constant";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { RouteOverview } from "./route-overview";
import { RouteStops } from "./route-stops";

/** One route: its details, vehicle and crew, then its stops. A route the API can't find (another
 * school's, or one the viewer does not run) says so, with a way back. */
export function RoutePage({ routeId }: { routeId: string }) {
  const t = useTranslations("transport.routes");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: currentUser } = useCurrentUser();
  const canUpdate = hasPermission(currentUser, ROUTE_KEYS.update);
  const query = useQuery({
    queryKey: queryKeys.detail(TRANSPORT_QUERY_MODULE, ROUTE_DETAIL_RESOURCE, routeId),
    queryFn: () => Services.transportRoutes.fetchRoute(routeId),
  });
  const { data: route, error, isPending } = query;

  // Before the data: a route that moved out of the viewer's reach must not stay on screen.
  if (error instanceof ApiError && error.isNotFound) {
    return (
      <EmptyState
        icon={RouteIcon}
        title={t("notFound")}
        description={t("notFoundDescription")}
        action={
          <Button variant="outline" asChild>
            <Link href={Paths.TRANSPORT_ROUTES}>{t("back")}</Link>
          </Button>
        }
      />
    );
  }

  if (route) {
    return (
      <div className="flex flex-col gap-5">
        <RouteOverview route={route} canUpdate={canUpdate} />
        <RouteStops routeId={route.id} canUpdate={canUpdate} />
      </div>
    );
  }

  if (isPending) {
    return (
      <div role="status" className="space-y-4">
        <span className="sr-only">{tCommon("loading")}</span>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <LoadErrorCard
      message={resolveErrorMessage(error, tErrors, t("loadOneError"))}
      onRetry={() => {
        void query.refetch();
      }}
    />
  );
}
