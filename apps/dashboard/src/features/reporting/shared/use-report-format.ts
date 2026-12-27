"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";

import { useSchoolTimeZone } from "@/hooks/use-school-time-zone";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDecimal, formatMoney } from "@/lib/format-decimal";
import { formatDate, isIsoDate } from "@/lib/helpers";
import type { ReportColumn } from "@/services";
import { useReportLabels } from "./use-report-labels";

/** Prints one cell; a chart's axis and a total use the same words and numbers as the table. */
export type ReportCellFormat = (
  column: { key: string; kind: ReportColumn["kind"] },
  value: unknown,
) => string;

function toText(value: unknown): string {
  if (typeof value === "string") return value;
  return typeof value === "number" || typeof value === "boolean"
    ? String(value)
    : JSON.stringify(value);
}

function formatPercent(locale: string, percent: string, scale: number): string {
  const share = Number(percent) / scale;
  return Number.isNaN(share)
    ? percent
    : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(share);
}

/** An instant on the school's clock, not the viewer's. */
function formatInstant(locale: string, instant: string, timeZone: string | undefined): string {
  const date = new Date(instant);
  return Number.isNaN(date.getTime())
    ? instant
    : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(
        date,
      );
}

function formatMonth(locale: string, day: string): string {
  return isIsoDate(day)
    ? new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
        new Date(`${day}T00:00:00Z`),
      )
    : day;
}

function formatLanguage(locale: string, code: string): string {
  try {
    return new Intl.DisplayNames(locale, { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Columns whose kind does not say how they read, as the source report's own screen shows them. */
const BY_KEY: Partial<Record<string, (locale: string, text: string) => string>> = {
  month: formatMonth,
  locale: formatLanguage,
  // A share from 0 to 1.
  loss_rate: (locale, text) => formatPercent(locale, text, 1),
};

export function useReportFormat(): ReportCellFormat {
  const t = useTranslations("reporting");
  const locale = useLocale();
  const labels = useReportLabels();
  const { timeZone } = useSchoolTimeZone();

  return useMemo<ReportCellFormat>(
    () =>
      ({ key, kind }, value) => {
        if (value === null || value === undefined || value === "") return EMPTY_VALUE;
        const text = toText(value);
        const byKey = BY_KEY[key];
        if (byKey) return byKey(locale, text);
        switch (kind) {
          case "date":
            return formatDate(text, locale);
          case "datetime":
            return formatInstant(locale, text, timeZone);
          case "integer":
          case "decimal":
            return formatDecimal(locale, text);
          case "money":
            return formatMoney(locale, text);
          case "percent":
            return formatPercent(locale, text, 100);
          case "boolean":
            return t(value === true ? "boolean.yes" : "boolean.no");
          case "enum":
            return labels.value(text);
          case "text":
          case "user":
            return text;
        }
      },
    [t, locale, labels, timeZone],
  );
}
