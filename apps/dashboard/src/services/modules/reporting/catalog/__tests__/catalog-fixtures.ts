import type { CatalogRun, ReportDefinition, ReportFilterDefinition } from "@/services";

/** Definitions and runs as `/reports` answers them (`core/reports/types.py`, each module's
 * `report_catalog.py`). */

export const CAMPUS_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
export const EXAM_ID = "2c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
export const EXPORT_JOB_ID = "88888888-8888-4888-8888-888888888888";

export function reportFilter(
  name: string,
  overrides: Partial<ReportFilterDefinition> = {},
): ReportFilterDefinition {
  return {
    name,
    kind: "reference",
    required: false,
    choices: [],
    minimum: null,
    maximum: null,
    decimal_places: null,
    ...overrides,
  };
}

/** `fees.collection-by-method`: a period, a bar chart, and a comparison. */
export function byMethod(overrides: Partial<ReportDefinition> = {}): ReportDefinition {
  return {
    key: "fees.collection-by-method",
    title: "Fee collection by payment method",
    description: "Payments received and refunds paid out in the period, by payment method.",
    period: "range",
    max_days: 366,
    filters: [reportFilter("campus")],
    columns: [
      { key: "method", kind: "enum" },
      { key: "count", kind: "integer" },
      { key: "total", kind: "money" },
    ],
    formats: ["csv", "xlsx", "pdf"],
    chart: { kind: "bar", x: "method", series: ["total"] },
    compare_on: "method",
    required_permissions: ["fees.report.view"],
    can_export: true,
    ...overrides,
  };
}

export function byMethodRun(overrides: Partial<CatalogRun> = {}): CatalogRun {
  return {
    columns: byMethod().columns,
    rows: [
      { method: "cash", count: 12, total: "1500.00" },
      { method: "bank_transfer", count: 3, total: "900.50" },
    ],
    totals: null,
    filters: { campus: null, start_date: "2026-12-01", end_date: "2026-12-31" },
    comparison: null,
    truncated: false,
    ...overrides,
  };
}

/** `exams.grade-distribution`: one required exam and no period. */
export function gradeDistribution(overrides: Partial<ReportDefinition> = {}): ReportDefinition {
  return {
    ...byMethod(),
    key: "exams.grade-distribution",
    title: "Grade distribution",
    description: "How many students got each grade in one exam.",
    period: "none",
    filters: [reportFilter("exam", { required: true })],
    columns: [
      { key: "grade", kind: "text" },
      { key: "is_passing", kind: "boolean" },
      { key: "students", kind: "integer" },
    ],
    chart: { kind: "bar", x: "grade", series: ["students"] },
    compare_on: null,
    ...overrides,
  };
}

/** `fees.outstanding-aging`: today's balances, so no period. */
export function outstandingAging(): ReportDefinition {
  return {
    ...byMethod(),
    key: "fees.outstanding-aging",
    title: "Outstanding fees and aging",
    description: "What each student owes today, by how many days it is past due.",
    period: "none",
    filters: [reportFilter("campus")],
    columns: [
      { key: "admission_number", kind: "text" },
      { key: "total_outstanding", kind: "money" },
    ],
    chart: null,
    compare_on: null,
  };
}

/** `attendance.defaulters` with a member type beside its threshold, so one form has every kind of
 * input a report can ask for. */
export function everyFilter(): ReportDefinition {
  return {
    ...byMethod(),
    key: "attendance.defaulters",
    title: "Attendance defaulters",
    filters: [
      reportFilter("section"),
      reportFilter("member_type", { kind: "enum", choices: ["student", "staff"] }),
      reportFilter("threshold", {
        kind: "decimal",
        minimum: "0",
        maximum: "100",
        decimal_places: 1,
      }),
    ],
    chart: null,
    compare_on: null,
  };
}
