import type { ApiSchemas } from "@schoolhub/api-client";

import type { VehicleStatus } from "@/services/modules/transport/vehicles/vehicles-type";

/** The generated wire shapes (ADR-0017): every row carries its report's `kind` (ADR-0022). */
export type TransportReportRow = ApiSchemas["TransportReportRow"];
export type TransportReportKind = TransportReportRow["kind"];
export type TransportReportRowOf<K extends TransportReportKind> = Extract<
  TransportReportRow,
  { kind: K }
>;
export type ReconciliationState = ApiSchemas["TransportReconciliationStateEnum"];

/** A report's filters, each sent only for the kinds that take it (`TRANSPORT_REPORT_FIELDS`). */
export interface TransportReportQuery {
  kind: TransportReportKind;
  startDate?: string;
  endDate?: string;
  /** The day a route's seats are counted on. */
  on?: string;
  campusId?: string;
  status?: VehicleStatus;
}

/** A report small enough to come back inline. */
export interface InlineTransportReport {
  kind: TransportReportKind;
  rows: TransportReportRow[];
}

/** An inline report, or the job that builds a larger one as a CSV. */
export type TransportReportRun = InlineTransportReport | { jobId: string };

/** Which inputs a report kind takes besides the campus. */
export interface TransportReportFields {
  /** A date range, required by the API. */
  period: boolean;
  day: boolean;
  status: boolean;
}

/** The report form as the URL holds it, blanks as `""`. */
export type TransportReportFormValues = Record<"from" | "to" | "day" | "campus" | "status", string>;

/** Why the form can't run yet. */
export type TransportReportProblem = "rangeOrder" | "rangeTooLong";

/** Which of `no_fee_set`'s three meanings a row has. */
export type NoFeeReason = "noPrice" | "noFeeHead" | "passedOver";

/** The month to bill, as any of its days, and the students' campus. */
export type BillRidersInput = ApiSchemas["BillRiders"];
export type RidersToBill = ApiSchemas["RidersToBill"];

/** A student Bill now could not bill for one session. The job's `result` is untyped in the contract. */
export interface RefusedRider {
  student_id: string;
  student_name: string;
  admission_number: string;
  session_id: string;
  session_name: string;
  reason: string;
}

export interface BillRidersResult {
  billed: number;
  nothingOwed: number;
  refused: RefusedRider[];
}
