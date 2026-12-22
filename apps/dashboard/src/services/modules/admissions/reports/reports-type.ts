import type { ApiSchemas } from "@schoolhub/api-client";

import type { EnquirySource } from "@/services/modules/admissions/enquiries/enquiries-type";

/**
 * The admissions reports' generated row shapes (ADR-0017). Each kind is its own endpoint
 * (`/reports/admissions-<kind>`) and its rows carry no `kind`, so the map below ties each kind
 * to its row type.
 */
export interface AdmissionReportRows {
  funnel: ApiSchemas["FunnelRow"];
  "campaign-performance": ApiSchemas["CampaignPerformanceRow"];
  "lead-pipeline": ApiSchemas["LeadPipelineRow"];
  "application-register": ApiSchemas["ApplicationRegisterRow"];
  "interview-outcomes": ApiSchemas["InterviewOutcomeRow"];
  waitlist: ApiSchemas["WaitlistRow"];
}

export type AdmissionReportKind = keyof AdmissionReportRows;

/** The row type of one report. */
export type AdmissionReportRowOf<K extends AdmissionReportKind> = AdmissionReportRows[K];

/** Shared with every report module (`services/shared/report-export.ts`). */
export type { ReportFormat } from "@/services/shared/report-export";

/**
 * A report's parameters. Every one is optional (the API has no required filter), and each kind
 * takes only some of them (`ADMISSION_REPORT_KIND_FIELDS`): the server refuses any other with a 400.
 */
export interface AdmissionReportQuery {
  kind: AdmissionReportKind;
  campaignId?: string;
  academicSessionId?: string;
  campusId?: string;
  classId?: string;
  source?: EnquirySource;
  /** A lead stage for `lead-pipeline`, an application status for `application-register`. */
  stage?: string;
  /** `YYYY-MM-DD`. */
  dateFrom?: string;
  dateTo?: string;
}

/** An inline report: its rows in the server's order, typed by its kind. */
export type AdmissionReportRun = {
  [K in AdmissionReportKind]: { kind: K; rows: AdmissionReportRows[K][] };
}[AdmissionReportKind];

/** Which enum a kind's `stage` filter takes, if any. */
export type AdmissionReportStage = "lead" | "application" | null;

/** Which inputs a report kind takes, beyond the campaign, session, campus and class every kind takes. */
export interface AdmissionReportKindFields {
  dates: boolean;
  source: boolean;
  stage: AdmissionReportStage;
}

/** The report form as the URL holds it (`ADMISSION_REPORT_URL_FILTERS`), blanks as `""`. */
export interface AdmissionReportFormValues {
  kind: string;
  from: string;
  to: string;
  source: string;
  stage: string;
  campaign: string;
  session: string;
  campus: string;
  class: string;
}
