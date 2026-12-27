"use client";

import { useId } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { LoadErrorCard } from "@/components/load-error-card";
import { REPORT_DASHBOARD_KEY } from "@/features/reporting/reporting-permissions";
import { isReportRefusal } from "@/features/reporting/shared/report-load-error";
import { useCurrentUser } from "@/hooks/use-current-user";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { REPORTING_QUERY_MODULE } from "@/services/modules/reporting/catalog/catalog-constant";
import { HOME_TILES_RESOURCE } from "@/services/modules/reporting/home-tiles/home-tiles-constant";
import { TodayTile } from "./today-tile";

/** The home page's figures, each read on its own. Nothing for someone who has none: no
 * permission, reporting turned off, or no tile. */
export function TodayRow() {
  const t = useTranslations("reporting.today");
  const tErrors = useTranslations("errors");
  const headingId = useId();
  const { data: user } = useCurrentUser();
  const canView = hasPermission(user, REPORT_DASHBOARD_KEY);
  const tiles = useQuery({
    queryKey: queryKeys.list(REPORTING_QUERY_MODULE, HOME_TILES_RESOURCE),
    queryFn: canView ? () => Services.homeTiles.fetchTiles() : skipToken,
    // Offline, it fails and says so instead of waiting.
    networkMode: "always",
  });

  if (!canView) return null;
  if (tiles.isError && !isReportRefusal(tiles.error)) {
    return (
      <LoadErrorCard
        message={resolveErrorMessage(
          foldUnknownFieldErrors(tiles.error),
          tErrors,
          t("loadError"),
          NON_FIELD,
        )}
        onRetry={() => {
          void tiles.refetch();
        }}
      />
    );
  }
  if (tiles.isError || !tiles.data?.length) return null;
  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h2 id={headingId} className="text-base font-semibold text-foreground">
        {t("title")}
      </h2>
      <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4 lg:gap-7.5">
        {tiles.data.map((tile) => (
          <li key={tile.key} className="min-w-0">
            <TodayTile tile={tile} />
          </li>
        ))}
      </ul>
    </section>
  );
}
