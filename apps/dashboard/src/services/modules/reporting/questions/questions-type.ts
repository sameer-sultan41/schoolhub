import type { ApiSchemas } from "@schoolhub/api-client";
import type {
  CatalogFormValues,
  CatalogRun,
  ReportKey,
} from "@/services/modules/reporting/catalog";

/** The report AI chose and its filters; a null filter is for the person to fill in. */
export type ResolvedReport = ApiSchemas["ResolvedReport"];

export interface ReportAnswer {
  resolved: ResolvedReport | null;
  /** Null when nothing ran. */
  result: CatalogRun | null;
  /** Reports to pick from, when none was chosen. */
  suggestions: ReportKey[];
  /** False when AI gave no answer at all: it failed, or the allowance is spent. */
  isAnswered: boolean;
  budgetWarning: boolean;
}

/** An answer's report as the filter form holds it. */
export interface ResolvedReportForm {
  values: CatalogFormValues;
  /** The fields the question left open, named as `ReportFormIssues` names them. */
  openFields: string[];
}
