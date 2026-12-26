"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";

import { humanizeSnakeCase } from "@/lib/helpers";
import type { ReportDefinition } from "@/services";

/**
 * The translated names of everything a report is made of. `reporting-messages.types-check.ts`
 * holds the messages to the generated enums; a name newer than this build is shown humanised, and
 * a newer report by the server's own English title.
 */
export function useReportLabels() {
  const t = useTranslations("reporting");

  return useMemo(() => {
    const named = (path: string, name: string) =>
      t.has(`${path}.${name}`) ? t(`${path}.${name}`) : humanizeSnakeCase(name);
    const ofReport = (definition: ReportDefinition, part: "title" | "description") =>
      t.has(`reports.${definition.key}.${part}`)
        ? t(`reports.${definition.key}.${part}`)
        : definition[part];

    return {
      title: (definition: ReportDefinition) => ofReport(definition, "title"),
      /** For a record that holds only its report's key. */
      titleOf: (key: string) => (t.has(`reports.${key}.title`) ? t(`reports.${key}.title`) : key),
      description: (definition: ReportDefinition) => ofReport(definition, "description"),
      column: (key: string) => named("columns", key),
      value: (value: string) => named("values", value),
      filter: (name: string) => named("filters", name),
      /** A total is named after its column unless it has a name of its own. */
      total: (key: string) => named(t.has(`totals.${key}`) ? "totals" : "columns", key),
      /** What an unset choice means. */
      blank: (name: string) => t(t.has(`form.blank.${name}`) ? `form.blank.${name}` : "form.all"),
    };
  }, [t]);
}
