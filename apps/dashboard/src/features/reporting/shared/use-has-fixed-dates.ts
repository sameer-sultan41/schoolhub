"use client";

import type { ReportConfig } from "@/services";
import { useReportDefinition } from "./use-report-definition";

/** Whether a report shows the same dates on every run. A period saved before the report stopped
 * taking one is not used, so it fixes nothing. */
export function useHasFixedDates(reportKey: string, config: ReportConfig | undefined): boolean {
  const isCustom = config?.period?.name === "custom";
  const { data: definition } = useReportDefinition(reportKey, { enabled: isCustom });
  return isCustom && definition !== undefined && definition.period !== "none";
}
