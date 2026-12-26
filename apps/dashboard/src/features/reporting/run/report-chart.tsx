"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  Card,
  CardContent,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@schoolhub/ui";
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import type { ReportCellFormat } from "@/features/reporting/shared/use-report-format";
import type { ReportColumn, ReportDefinition } from "@/services";
import type { PairedReportRow } from "./pair-report-rows";

/** The theme's categorical colours, in their fixed order (see `theme.css`). */
const COLORS = [
  "var(--sh-color-chart-1)",
  "var(--sh-color-chart-2)",
  "var(--sh-color-chart-3)",
  "var(--sh-color-chart-4)",
  "var(--sh-color-chart-5)",
  "var(--sh-color-chart-6)",
] as const;

/** More bars than this cannot be read; the table shows them. */
const BAR_MAX_ROWS = 40;
/** A line reads as a shape, so it takes a point for each day of the longest range. */
const LINE_MAX_ROWS = 366;
/** Up to here a line's points are marked and spaced like bars. */
const LINE_MARKED_MAX_ROWS = 40;
const ROW_MIN_WIDTH_REM = 4;
const TICK_MAX_LENGTH = 14;
const BAR_MAX_WIDTH = 32;

/** One bar or line: a column's figures in one of the two periods. */
export interface ReportChartSeries {
  column: ReportColumn;
  period: keyof PairedReportRow;
  label: string;
}

export interface ReportChartProps {
  title: string;
  chart: NonNullable<ReportDefinition["chart"]>;
  /** The column along the axis. */
  axis: ReportColumn;
  series: readonly ReportChartSeries[];
  rows: readonly PairedReportRow[];
  format: ReportCellFormat;
}

function toNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const number = Number(value);
  return Number.isNaN(number) ? undefined : number;
}

function shorten(label: string): string {
  const letters = Array.from(label);
  return letters.length > TICK_MAX_LENGTH
    ? `${letters.slice(0, TICK_MAX_LENGTH - 1).join("")}…`
    : label;
}

/** A report's chart, drawn from the same rows and in the same words as the table under it. */
export function ReportChart({ title, chart, axis, series, rows, format }: ReportChartProps) {
  const t = useTranslations("reporting.chart");
  const locale = useLocale();

  const isLine = chart.kind === "line";
  const limit = isLine ? LINE_MAX_ROWS : BAR_MAX_ROWS;
  if (rows.length > limit) {
    return <p className="text-sm text-muted-foreground">{t("tooMany", { limit })}</p>;
  }
  const isLongLine = isLine && rows.length > LINE_MARKED_MAX_ROWS;

  const first = series[0];
  const names = series.map((_, index) => `s${String(index)}`);
  const config: ChartConfig = Object.fromEntries(
    series.map(({ label }, index) => [
      `s${String(index)}`,
      { label, color: COLORS[index % COLORS.length] },
    ]),
  );
  const data = rows.map((row) => ({
    category: format(axis, (row.current ?? row.earlier)?.[axis.key]),
    ...Object.fromEntries(
      series.map(({ column, period }, index) => [
        `s${String(index)}`,
        toNumber(row[period]?.[column.key]),
      ]),
    ),
  }));
  const compact = new Intl.NumberFormat(locale, { notation: "compact" });

  const parts = (
    <>
      <CartesianGrid vertical={false} />
      <XAxis
        dataKey="category"
        tickFormatter={shorten}
        tickLine={false}
        axisLine={false}
        tickMargin={8}
        minTickGap={8}
      />
      <YAxis
        tickFormatter={(value: number) => compact.format(value)}
        tickLine={false}
        axisLine={false}
        width={56}
      />
      <ChartTooltip
        content={
          <ChartTooltipContent
            className="max-w-64 break-words"
            valueFormatter={(value) => (first ? format(first.column, value) : String(value))}
          />
        }
      />
      {series.length > 1 && <ChartLegend content={<ChartLegendContent className="flex-wrap" />} />}
    </>
  );

  return (
    <Card>
      <CardContent>
        {/* Left to right in every language: SVG text anchors flip under `dir=rtl` and the axis
            labels would run into the bars. */}
        <div className="overflow-x-auto" dir="ltr">
          <ChartContainer
            config={config}
            label={t("label", {
              report: title,
              series: new Intl.ListFormat(locale).format(series.map(({ label }) => label)),
            })}
            className="aspect-auto h-72 w-full"
            style={
              isLongLine ? undefined : { minWidth: `${String(rows.length * ROW_MIN_WIDTH_REM)}rem` }
            }
          >
            {isLine ? (
              // No focusable plot inside `role="img"`: keyboard readers have the table.
              <LineChart data={data} accessibilityLayer={false}>
                {parts}
                {names.map((name) => (
                  <Line
                    key={name}
                    dataKey={name}
                    type="linear"
                    stroke={`var(--color-${name})`}
                    strokeWidth={2}
                    dot={isLongLine ? false : { r: 4, fill: `var(--color-${name})` }}
                  />
                ))}
              </LineChart>
            ) : (
              <BarChart data={data} accessibilityLayer={false} barGap={2}>
                {parts}
                {names.map((name) => (
                  <Bar
                    key={name}
                    dataKey={name}
                    fill={`var(--color-${name})`}
                    radius={[4, 4, 0, 0]}
                    maxBarSize={BAR_MAX_WIDTH}
                  />
                ))}
              </BarChart>
            )}
          </ChartContainer>
        </div>
      </CardContent>
    </Card>
  );
}
