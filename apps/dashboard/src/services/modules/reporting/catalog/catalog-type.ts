import type { ApiSchemas } from "@schoolhub/api-client";

export type ReportDefinition = ApiSchemas["ReportDefinition"];
export type ReportKey = ApiSchemas["ReportKeyEnum"];
export type ReportFilterDefinition = ApiSchemas["ReportFilter"];
export type ReportColumn = ApiSchemas["ReportColumn"];
export type ReportColumnKey = ApiSchemas["ReportColumnKeyEnum"];
export type ReportPeriodName = ApiSchemas["ReportPeriodNameEnum"];
export type ReportComparisonName = ApiSchemas["ReportComparisonEnum"];
export type ReportOption = ApiSchemas["ReportOption"];
/** What a run or an export is asked for: filters, period and comparison. */
export type ReportConfig = ApiSchemas["ReportConfig"];
export type CatalogRun = ApiSchemas["ReportRun"];
/** One row, keyed by column key. */
export type ReportRow = CatalogRun["rows"][number];

/** The part of the school a report belongs to: the first part of its key. */
export type ReportArea = ReportKey extends `${infer Area}.${string}` ? Area : never;

/** The period control's state, blanks as `""`. `from` and `to` are a custom range's, `date` a
 * custom day's. */
export interface ReportPeriodValues {
  name: ReportPeriodName;
  from: string;
  to: string;
  date: string;
}

/** The whole filter form's state. A saved report and an AI answer fill the same shape. */
export interface CatalogFormValues {
  /** By filter name; a blank or missing one is not set. */
  filters: Record<string, string>;
  period: ReportPeriodValues;
  compare: ReportComparisonName | "";
  /** The fields whose value the source held but could not be read, named as `ReportFormIssues`
   * names them. The report does not run until each is changed or cleared. */
  unreadable: readonly string[];
}

/** Why a value cannot be sent yet. The form words it. */
export type ReportFormIssue =
  | { code: "required" }
  | { code: "unreadable" }
  | { code: "dateInvalid" }
  | { code: "number" }
  | { code: "numberRange"; min: string; max: string }
  | { code: "numberMin"; min: string }
  | { code: "numberMax"; max: string }
  | { code: "decimalPlaces"; count: number }
  | { code: "datesMissing" }
  | { code: "dateMissing" }
  | { code: "datesReversed" }
  | { code: "rangeTooLong"; count: number };

/** Issues under the names the API's 422 uses: `filters.<name>`, `period` and `compare`. */
export type ReportFormIssues = Record<string, ReportFormIssue>;
