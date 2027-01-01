"use client";

import { Building2, GraduationCap, IdCard, type LucideIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { BadgeDot, Card, CardContent, CardHeader, CardTitle, Skeleton } from "@schoolhub/ui";

import { QueryErrorMessage } from "@/app/(app)/shell/dashboard/query-error-message";
import { formatCount } from "@/app/(app)/shell/dashboard/format-count";
import { useDashboardOverview } from "@/hooks/use-dashboard-overview";

/**
 * Repurposed from the vendor Metronic template's highlights.tsx (originally a sales
 * KPI card with social-channel trend rows) into a real reference-data overview. The
 * original's per-row trend arrows/percentages are dropped rather than faked — the API
 * has no historical comparison for these counts.
 */
interface HighlightsRow {
  icon: LucideIcon;
  text: string;
  total: number | null;
}

export function Highlights({ limit }: { limit?: number }) {
  const t = useTranslations("dashboard.shape");
  const locale = useLocale();
  const { overview, canViewStudents } = useDashboardOverview();
  const { data, isPending, isError, error } = overview;

  if (isError) {
    return (
      <Card className="h-full">
        <CardHeader>
          <CardTitle>{t("referenceOverview")}</CardTitle>
        </CardHeader>
        <QueryErrorMessage error={error} />
      </Card>
    );
  }

  if (isPending) {
    return (
      <Card className="h-full">
        <CardHeader>
          <CardTitle>{t("referenceOverview")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 p-5 lg:p-7.5 lg:pt-4">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-2 w-full" />
          <div className="grid gap-3">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-5 w-full" />
            ))}
          </div>
        </CardContent>
      </Card>
    );
  }

  // Coalesced to 0 here specifically for the proportional bar — an unknown count
  // contributes no width to a proportion. The row list below still shows the raw
  // nullable value via formatCount, which renders "—" rather than a fabricated 0.
  const segments = [
    { label: t("classes"), value: data.classes ?? 0, color: "bg-green-500" },
    { label: t("sections"), value: data.sections ?? 0, color: "bg-destructive" },
    { label: t("subjects"), value: data.subjects ?? 0, color: "bg-violet-500" },
  ];
  const segmentTotal = segments.reduce((sum, segment) => sum + segment.value, 0);

  const rows: HighlightsRow[] = [
    { icon: GraduationCap, text: t("classes"), total: data.classes },
    { icon: IdCard, text: t("staff"), total: data.staff },
    { icon: Building2, text: t("campuses"), total: data.campuses },
  ];

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>{t("referenceOverview")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 p-5 lg:p-7.5 lg:pt-4">
        {canViewStudents && (
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-normal text-secondary-foreground">
              {t("enrolledStudents")}
            </span>
            <span className="text-mono text-3xl font-semibold">
              {formatCount(locale, data.students)}
            </span>
          </div>
        )}
        {segmentTotal > 0 ? (
          <div className="mb-1.5 flex items-center gap-1">
            {segments.map((segment) => (
              <div
                key={segment.label}
                className={`h-2 rounded-xs ${segment.color}`}
                style={{ width: `${(segment.value / segmentTotal) * 100}%` }}
              />
            ))}
          </div>
        ) : null}
        <div className="mb-1 flex flex-wrap items-center gap-4">
          {segments.map((segment) => (
            <div key={segment.label} className="flex items-center gap-1.5">
              <BadgeDot className={segment.color} />
              <span className="text-sm font-normal text-foreground">{segment.label}</span>
            </div>
          ))}
        </div>
        <div className="border-b border-input"></div>
        <div className="grid gap-3">
          {rows.slice(0, limit).map((row, index) => (
            <div key={index} className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <row.icon className="size-4.5 text-muted-foreground" aria-hidden="true" />
                <span className="text-mono text-sm font-normal">{row.text}</span>
              </div>
              <span className="text-sm font-medium text-foreground">
                {formatCount(locale, row.total)}
              </span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
