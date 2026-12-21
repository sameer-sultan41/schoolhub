import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017): every row carries its report's `kind` (ADR-0022). */
export type HrReportRow = ApiSchemas["HrReportRow"];
/** The generated schema names no kind enum; the row union's discriminator is the same list. */
export type HrReportKind = HrReportRow["kind"];
export type HrReportView = ApiSchemas["HrReportCalendarViewEnum"];
export type HrReportSummary = ApiSchemas["HrReportSummary"];
export type HrAnomalies = ApiSchemas["HrAnomalies"];
export type HrAnomaly = ApiSchemas["HrAnomaly"];
export type HrAnomalyRule = ApiSchemas["HrAnomalyRuleEnum"];
export type LopRow = ApiSchemas["LopRow"];
/** Shared with every report module (`services/shared/report-export.ts`). */
export type { ReportFormat } from "@/services/shared/report-export";

/** The row type of one report, narrowed on its `kind`. */
export type HrReportRowOf<K extends HrReportKind> = Extract<HrReportRow, { kind: K }>;

/** A report's filters. Dates are `YYYY-MM-DD`, left out only for a staff history without a
 * range; the rest are sent only for the kinds that take them (`HR_REPORT_KIND_FIELDS`). */
export interface HrReportQuery {
  kind: HrReportKind;
  startDate?: string;
  endDate?: string;
  campusId?: string;
  departmentId?: string;
  designationId?: string;
  leaveTypeId?: string;
  staffId?: string;
  view?: HrReportView;
}

/** A report small enough to come back inline (`SYNCHRONOUS_ROW_LIMIT` rows). */
export interface InlineHrReport {
  kind: HrReportKind;
  rows: HrReportRow[];
}

/** A report too large to return inline: the server built it as a CSV job instead. */
export interface QueuedHrReport {
  jobId: string;
}

export type HrReportRun = InlineHrReport | QueuedHrReport;

/** Which inputs a report kind takes, and what it allows. */
export interface HrReportKindFields {
  /** Narrowed to one leave type (the leave and LOP kinds). */
  leaveType: boolean;
  /** Daily or weekly rows (`absence-calendar`). */
  view: boolean;
  /** One staff member, required, and the dates optional (`staff-history`). */
  staff: boolean;
  /** Whether `:summarize` accepts it (`ai.REFUSED_KINDS` refuses staff history). */
  summarize: boolean;
  /** The widest range, inclusive (`builders.RANGE_LIMITS`). */
  maxRangeDays: number;
}

/** The report form as the URL holds it (`HR_REPORT_URL_FILTERS`), blanks as `""`. */
export interface HrReportFormValues {
  from: string;
  to: string;
  campusId: string;
  departmentId: string;
  designationId: string;
  leaveTypeId: string;
  staffId: string;
  view: string;
}

/** Why the form can't run yet, or `null` when it can. */
export type HrReportProblem = "rangeOrder" | "rangeTooLong" | "rangeIncomplete" | "staffMissing";

/** An AI summary and its budget flag (`meta.budget_warning`). */
export interface HrReportSummaryResult {
  summary: HrReportSummary;
  budgetWarning: boolean;
}

/** `GET /hr-anomalies`; the server defaults `as_of` to today and the window to 180 days. */
export interface HrAnomaliesQuery {
  campusId?: string;
}

/** `GET /lop-summary`: an inclusive range of at most `LOP_MAX_RANGE_DAYS` days. */
export interface LopSummaryQuery {
  startDate: string;
  endDate: string;
  campusId?: string;
}

/**
 * An anomaly's evidence, read per rule. The schema types it as an open object
 * (`hr_leave/analytics/anomalies.py` builds it), so the helper narrows it.
 */
export type HrAnomalyEvidence =
  | {
      rule: "adjacent_weekend_sick";
      sickDays: number;
      adjacentDays: number;
      share: number;
      dates: string[];
    }
  | { rule: "pre_holiday_cluster"; starts: number; leave: { startDate: string; holiday: string }[] }
  | { rule: "lateness_outlier"; lateMarks: number; meanLateMinutes: number };
