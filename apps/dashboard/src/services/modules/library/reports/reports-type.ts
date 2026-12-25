import type { ApiSchemas } from "@schoolhub/api-client";
import type { OffsetPagination } from "@schoolhub/types";

/** Each report's generated body: one page of rows, and totals over every row. */
export interface LibraryReportData {
  circulation: ApiSchemas["LibraryCirculationReportData"];
  overdue: ApiSchemas["LibraryOverdueReportData"];
  utilization: ApiSchemas["LibraryUtilizationReportData"];
  "stock-audit": ApiSchemas["LibraryStockAuditReportData"];
}

export type LibraryReportKind = keyof LibraryReportData;
export type LibraryReportRowOf<K extends LibraryReportKind> = LibraryReportData[K]["rows"][number];
export type LibraryReportTotalsOf<K extends LibraryReportKind> = LibraryReportData[K]["totals"];

export type LibraryUtilizationView = ApiSchemas["LibraryUtilizationViewEnum"];
export type LibraryPersonType = ApiSchemas["PersonTypeEnum"];
export type LibraryAgeingBucket = ApiSchemas["AgeingBucketEnum"];

/** A report's filters. Each kind takes only some (`LIBRARY_REPORT_KIND_FIELDS`): the server
 * refuses any other with a 400. */
export interface LibraryReportQuery {
  kind: LibraryReportKind;
  /** `YYYY-MM-DD`, both or neither. */
  startDate?: string;
  endDate?: string;
  campusId?: string;
  categoryId?: string;
  classId?: string;
  memberType?: LibraryPersonType;
  view?: LibraryUtilizationView;
}

export interface LibraryReportPageQuery {
  page: number;
  pageSize: number;
}

/** One page of a report, typed by its kind. */
export type LibraryReportRun = {
  [K in LibraryReportKind]: {
    kind: K;
    rows: LibraryReportRowOf<K>[];
    totals: LibraryReportTotalsOf<K>;
    pagination?: OffsetPagination;
  };
}[LibraryReportKind];

/** Which filters a kind takes beyond the campus and the category every kind takes. */
export interface LibraryReportKindFields {
  /** The days the server covers when no dates are sent, or `null` for a kind with no dates. */
  defaultDays: number | null;
  borrower: boolean;
  view: boolean;
}

/** The report form as the URL holds it, blanks as `""`. */
export interface LibraryReportFormValues {
  kind: string;
  from: string;
  to: string;
  campus: string;
  category: string;
  class: string;
  member: string;
  view: string;
}

/** Shared with every report module (`services/shared/report-export.ts`). */
export type { ReportFormat } from "@/services/shared/report-export";
