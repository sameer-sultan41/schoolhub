import { isIsoDate } from "@/lib/helpers";
import { VEHICLE_STATUSES } from "@/services/modules/transport/vehicles/vehicles-constant";
import { enumUrlFilter, UUID_URL_FILTER } from "@/services/shared/transport";
import type {
  NoFeeReason,
  ReconciliationState,
  TransportReportFields,
  TransportReportKind,
  TransportReportQuery,
} from "./transport-reports-type";

/** The transport-reports module's constants. */

/** Its own query-key module: a report is a snapshot, re-run by hand, not reloaded by each write. */
export const TRANSPORT_REPORTS_QUERY_MODULE = "transport-reports";
export const TRANSPORT_REPORT_RESOURCE = "report";
export const RIDERS_TO_BILL_RESOURCE = "riders-to-bill";
/** Apart from the reports' own module, so reloading them does not poll a finished job again. */
export const BILL_RIDERS_JOB_MODULE = "transport-bill-riders-job";

/** Mirrors `builders.MAX_REPORT_RANGE_DAYS`, both ends counted; the server checks it again. */
export const TRANSPORT_REPORT_MAX_RANGE_DAYS = 366;
/** Mirrors `builders.SYNCHRONOUS_ROW_LIMIT`: a larger report is built as a file. */
export const TRANSPORT_REPORT_INLINE_ROW_LIMIT = 2000;
/** A period report opens on this many days, today included. */
export const TRANSPORT_REPORT_DEFAULT_RANGE_DAYS = 30;

/** Each kind's inputs, in the tabs' order. */
export const TRANSPORT_REPORT_FIELDS: Record<TransportReportKind, TransportReportFields> = {
  "fleet-register": { period: false, day: false, status: true },
  "route-utilization": { period: false, day: true, status: false },
  "maintenance-cost": { period: true, day: false, status: false },
  "billing-reconciliation": { period: true, day: false, status: false },
};
export const TRANSPORT_REPORT_KINDS = Object.keys(TRANSPORT_REPORT_FIELDS) as TransportReportKind[];
export const DEFAULT_TRANSPORT_REPORT_KIND: TransportReportKind = "fleet-register";

/** The states, those that need someone to act first; keyed so the compiler finds a missing one. */
const RECONCILIATION_STATES_SET: Record<ReconciliationState, true> = {
  no_fee_set: true,
  over_billed: true,
  no_fee_structure: true,
  needs_bill_now: true,
  not_yet_invoiced: true,
  waived: true,
  billed: true,
};
export const RECONCILIATION_STATES = Object.keys(
  RECONCILIATION_STATES_SET,
) as ReconciliationState[];
export const NO_FEE_REASONS: readonly NoFeeReason[] = ["noPrice", "noFeeHead", "passedOver"];

const DATE_URL_FILTER = { default: "", isValid: isIsoDate };
export const TRANSPORT_REPORT_URL_FILTERS = {
  from: DATE_URL_FILTER,
  to: DATE_URL_FILTER,
  day: DATE_URL_FILTER,
  campus: UUID_URL_FILTER,
  status: enumUrlFilter(VEHICLE_STATUSES),
};
/** What a change of report keeps. */
export const TRANSPORT_REPORT_SHARED_KEYS = ["from", "to", "campus"] as const;

/** The tables keep the server's order, and their columns change with the kind. */
export const TRANSPORT_REPORT_NO_COLUMN_IDS: readonly string[] = [];
export const TRANSPORT_REPORT_DEFAULT_SORTING: { id: string; desc: boolean }[] = [];

/** camelCase query key -> the API's param; `kind` is the path. */
export const TRANSPORT_REPORT_QUERY_FIELDS: ReadonlyArray<
  readonly [Exclude<keyof TransportReportQuery, "kind">, string]
> = [
  ["startDate", "start_date"],
  ["endDate", "end_date"],
  ["on", "on"],
  ["campusId", "campus"],
  ["status", "status"],
];
