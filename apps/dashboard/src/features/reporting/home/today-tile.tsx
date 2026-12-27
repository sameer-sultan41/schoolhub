"use client";

import { useRef } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Button, StatCard, type StatCardProps } from "@schoolhub/ui";
import {
  Award,
  Boxes,
  CalendarCheck,
  CalendarOff,
  ClipboardList,
  Library,
  ReceiptText,
  Wallet,
  Wrench,
} from "lucide-react";

import { reportPath } from "@/config/paths";
import { reportConfigPath } from "@/features/reporting/run/report-url";
import { isReportRefusal } from "@/features/reporting/shared/report-load-error";
import { useReportFormat } from "@/features/reporting/shared/use-report-format";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type HomeTile, type HomeTileFigure, type HomeTileKey } from "@/services";
import { REPORTING_QUERY_MODULE } from "@/services/modules/reporting/catalog/catalog-constant";
import { HOME_TILES_RESOURCE } from "@/services/modules/reporting/home-tiles/home-tiles-constant";

const LOOKS: Record<HomeTileKey, Pick<StatCardProps, "icon" | "accent">> = {
  "attendance.today": { icon: CalendarCheck, accent: 1 },
  "fees.collected-this-month": { icon: Wallet, accent: 2 },
  "fees.outstanding": { icon: ReceiptText, accent: 2 },
  "admissions.open-applications": { icon: ClipboardList, accent: 3 },
  "hr.on-leave-today": { icon: CalendarOff, accent: 4 },
  "library.overdue": { icon: Library, accent: 5 },
  "certificates.pending": { icon: Award, accent: 6 },
  "inventory.low-stock": { icon: Boxes, accent: 3 },
  "transport.maintenance-due": { icon: Wrench, accent: 4 },
};

/** One tile: its first figure large, any other below it, and the report behind them. */
export function TodayTile({ tile }: { tile: HomeTile }) {
  const t = useTranslations("reporting.today");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const labels = useReportLabels();
  const format = useReportFormat();
  const tileRef = useRef<HTMLDivElement>(null);
  const reading = useQuery({
    queryKey: queryKeys.detail(REPORTING_QUERY_MODULE, HOME_TILES_RESOURCE, tile.key),
    queryFn: () => Services.homeTiles.fetchTile(tile.key),
    networkMode: "always",
  });

  const isLoading = reading.isPending || (reading.isError && reading.isFetching);
  // An earlier figure is not shown after a failure: it can be another day's.
  const shown = reading.isSuccess ? reading.data : undefined;
  const [main, ...others] = shown?.figures ?? [];
  const value = main?.value ?? null;

  function state(): StatCardProps["state"] {
    if (isLoading) return "loading";
    return value === null ? "unavailable" : "ready";
  }
  // A tile or figure newer than this build has no text here yet.
  const figureName = ({ key }: HomeTileFigure) =>
    t.has(`figures.${key}`) ? t(`figures.${key}`) : labels.column(key);

  const label = t.has(`tiles.${tile.key}`) ? t(`tiles.${tile.key}`) : tile.title;

  return (
    <div
      ref={tileRef}
      role="group"
      aria-label={label}
      tabIndex={-1}
      className="h-full outline-none"
    >
      <StatCard
        {...LOOKS[tile.key]}
        // A long amount wraps in a narrow card.
        className="h-full break-words"
        label={label}
        value={main === undefined ? "" : format(main, main.value)}
        state={state()}
        unavailableLabel={t(reading.isError ? "failed" : "nothingYet")}
        footer={
          <div className="space-y-1.5">
            {isLoading && <span className="sr-only">{tCommon("loading")}</span>}
            {main !== undefined && <p>{figureName(main)}</p>}
            {others.map((figure) => (
              <p key={figure.key}>
                {t("otherFigure", {
                  figure: figureName(figure),
                  value: format(figure, figure.value),
                })}
              </p>
            ))}
            {shown !== undefined && <p>{t("asOf", { day: formatDate(shown.as_of, locale) })}</p>}
            {reading.isError && !isReportRefusal(reading.error) && (
              <Button
                variant="outline"
                size="sm"
                disabled={reading.isFetching}
                onClick={() => {
                  void reading.refetch();
                  // This button goes away with the failure.
                  tileRef.current?.focus();
                }}
              >
                {tCommon("retry")}
              </Button>
            )}
            <p>
              <Link
                href={
                  tile.report_period === null
                    ? reportPath(tile.report_key)
                    : reportConfigPath(tile.report_key, { period: { name: tile.report_period } })
                }
                className="font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("openReport", { report: labels.titleOf(tile.report_key) })}
              </Link>
            </p>
          </div>
        }
      />
    </div>
  );
}
