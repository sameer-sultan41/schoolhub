"use client";

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import {
  Card,
  CardContent,
  EmptyState,
  Skeleton,
  ToggleGroup,
  ToggleGroupItem,
} from "@schoolhub/ui";
import { Users } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { ManifestDownloadButton } from "@/features/transport/manifest/manifest-download-button";
import { ReportDelayButton } from "@/features/transport/manifest/report-delay-button";
import { CoverStatus } from "@/features/transport/routes/cover-status";
import { ROUTE_SHIFT_KEYS } from "@/features/transport/shared/transport-labels";
import { resolveErrorMessage } from "@/lib/error-message";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services, type RouteRecord, type TripShift } from "@/services";
import { ROUTE_MANIFEST_RESOURCE } from "@/services/modules/transport/routes/routes-constant";
import { tripAt, tripsOf } from "@/services/modules/transport/routes/routes-helper";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { ManifestRiders } from "./manifest-riders";

/** One route the viewer runs: whether it can run today, the riders of the chosen run, and what the
 * crew does with it. The run is not kept in the URL. */
export function MyRouteCard({ route }: { route: RouteRecord }) {
  const t = useTranslations("transport");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const headingId = useId();
  const trips = tripsOf(route);
  const [picked, setPicked] = useState<TripShift>(() => tripAt(route, new Date().getHours()));
  // The route's shift can change under the page.
  const shift = trips.includes(picked) ? picked : (trips[0] ?? picked);

  const manifest = useQuery({
    queryKey: queryKeys.list(TRANSPORT_QUERY_MODULE, ROUTE_MANIFEST_RESOURCE, {
      routeId: route.id,
      shift,
    }),
    queryFn: () => Services.transportRoutes.fetchManifest(route.id, shift),
  });

  // A failed refresh keeps the list on screen: a phone on the road often loses its connection. A
  // refusal does not, as the route may no longer be theirs.
  const isRefreshLost =
    manifest.data !== undefined && manifest.error instanceof ApiError && manifest.error.isTransient;
  const error = isRefreshLost ? null : manifest.error;

  function riders() {
    if (error) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(error, tErrors, t("manifest.loadError"), "shift")}
          onRetry={() => {
            void manifest.refetch();
          }}
        />
      );
    }
    if (manifest.data === undefined) {
      return (
        <div role="status">
          <span className="sr-only">{tCommon("loading")}</span>
          <Skeleton className="h-40 w-full" />
        </div>
      );
    }
    if (manifest.data.riders.length === 0) {
      return (
        <EmptyState
          icon={Users}
          title={t("manifest.emptyTitle")}
          description={t("manifest.emptyDescription")}
        />
      );
    }
    return <ManifestRiders riders={manifest.data.riders} />;
  }

  return (
    <Card role="region" aria-labelledby={headingId}>
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 id={headingId} className="text-lg font-semibold text-foreground">
            {route.name}
          </h2>
          <CoverStatus route={route} />
        </div>
        <p className="text-sm text-muted-foreground">
          {route.vehicle_registration_no ?? t("myRoute.noVehicle")}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {trips.length > 1 && (
            <ToggleGroup
              type="single"
              variant="outline"
              aria-label={t("delay.run")}
              value={shift}
              onValueChange={(next) => {
                // Radix reports "" when the pressed item is pressed again.
                const trip = trips.find((item) => item === next);
                if (trip) setPicked(trip);
              }}
            >
              {trips.map((trip) => (
                <ToggleGroupItem key={trip} value={trip}>
                  {t(ROUTE_SHIFT_KEYS[trip])}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          <ReportDelayButton route={route} shift={shift} />
          <ManifestDownloadButton route={route} shift={shift} />
        </div>
        {manifest.data && !error && (
          <p className="text-sm text-muted-foreground">
            {t("manifest.heading", {
              shift: t(ROUTE_SHIFT_KEYS[shift]),
              date: formatDate(manifest.data.date, locale),
              count: manifest.data.riders.length,
            })}
          </p>
        )}
        {riders()}
      </CardContent>
    </Card>
  );
}
