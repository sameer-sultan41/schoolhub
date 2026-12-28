import { copyMappedFields, isIsoDate } from "@/lib/helpers";
import { inclusiveDays } from "@/services/modules/hr-reports/hr-reports-helper";
import { VEHICLE_STATUSES } from "@/services/modules/transport/vehicles/vehicles-constant";
import type { ReportFormat } from "@/services/shared/report-export";
import { addIsoDays, enumFilter } from "@/services/shared/transport";
import {
  TRANSPORT_REPORT_DEFAULT_RANGE_DAYS,
  TRANSPORT_REPORT_FIELDS,
  TRANSPORT_REPORT_MAX_RANGE_DAYS,
  TRANSPORT_REPORT_QUERY_FIELDS,
} from "./transport-reports-constant";
import type {
  BillRidersInput,
  BillRidersResult,
  NoFeeReason,
  RefusedRider,
  TransportReportFormValues,
  TransportReportKind,
  TransportReportProblem,
  TransportReportQuery,
  TransportReportRow,
  TransportReportRowOf,
} from "./transport-reports-type";

/** The transport-reports module's pure helpers. */

export function isTransportReportKind(value: string): value is TransportReportKind {
  return Object.hasOwn(TRANSPORT_REPORT_FIELDS, value);
}

/** The values the form shows and sends: the URL's, a blank date as its default. */
export function effectiveTransportReportValues(
  values: TransportReportFormValues,
  today: string,
): TransportReportFormValues {
  return {
    ...values,
    from: values.from || addIsoDays(today, 1 - TRANSPORT_REPORT_DEFAULT_RANGE_DAYS),
    to: values.to || today,
    day: values.day || today,
  };
}

/** Why the form can't run, from its effective values; `null` when it can. */
export function transportReportProblem(
  kind: TransportReportKind,
  { from, to }: TransportReportFormValues,
): TransportReportProblem | null {
  if (!TRANSPORT_REPORT_FIELDS[kind].period) return null;
  if (to < from) return "rangeOrder";
  return inclusiveDays(from, to) > TRANSPORT_REPORT_MAX_RANGE_DAYS ? "rangeTooLong" : null;
}

/** The report the effective values describe, with only what the kind takes; `null` while it can't
 * be run. */
export function toTransportReportQuery(
  kind: TransportReportKind,
  values: TransportReportFormValues,
): TransportReportQuery | null {
  if (transportReportProblem(kind, values) !== null) return null;
  const fields = TRANSPORT_REPORT_FIELDS[kind];
  return {
    kind,
    startDate: fields.period ? values.from : undefined,
    endDate: fields.period ? values.to : undefined,
    on: fields.day ? values.day : undefined,
    campusId: values.campus || undefined,
    status: fields.status ? enumFilter(VEHICLE_STATUSES, values.status) : undefined,
  };
}

/** The report's query string, and the export's body without its `format`. */
export function toTransportReportParams(query: TransportReportQuery): Record<string, string> {
  const params: Record<string, string> = {};
  copyMappedFields(query, TRANSPORT_REPORT_QUERY_FIELDS, (value) => value !== undefined, params);
  return params;
}

export function isSameTransportReport(a: TransportReportQuery, b: TransportReportQuery): boolean {
  return (
    a.kind === b.kind &&
    JSON.stringify(toTransportReportParams(a)) === JSON.stringify(toTransportReportParams(b))
  );
}

/** The rows of one kind, narrowed on `row.kind`. */
export function transportRowsOfKind<K extends TransportReportKind>(
  rows: readonly TransportReportRow[],
  kind: K,
): TransportReportRowOf<K>[] {
  return rows.filter((row): row is TransportReportRowOf<K> => row.kind === kind);
}

/** The downloaded file's name hint, e.g. `transport-maintenance-cost-2026-12-01.xlsx`. */
export function transportReportFilename(query: TransportReportQuery, format: ReportFormat): string {
  const day = query.startDate ?? query.on;
  return `transport-${query.kind}${day ? `-${day}` : ""}.${format}`;
}

/**
 * Which of its three meanings `no_fee_set` has on this row, in the order the server decides
 * (`state_of`). The over-billed amount is null only while a ride has no price; an unbilled amount
 * without that means the school has no usable fee head; what is left is a ride that was passed over.
 */
export function noFeeReason(
  row: Pick<
    TransportReportRowOf<"billing-reconciliation">,
    "over_billed_amount" | "unbilled_amount"
  >,
): NoFeeReason {
  if (row.over_billed_amount === null) return "noPrice";
  return Number(row.unbilled_amount) > 0 ? "noFeeHead" : "passedOver";
}

/** What Bill now is asked for from the form's `YYYY-MM`; `null` while that is not a month. */
export function toBillRidersInput(month: string, campusId?: string): BillRidersInput | null {
  const day = `${month}-01`;
  if (!isIsoDate(day)) return null;
  return campusId ? { month: day, campus: campusId } : { month: day };
}

function isRefusedRider(value: unknown): value is RefusedRider {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return [
    "student_id",
    "student_name",
    "admission_number",
    "session_id",
    "session_name",
    "reason",
  ].every((key) => typeof row[key] === "string");
}

/** The finished billing job's own counts and refusals. */
export function toBillRidersResult(result: Record<string, unknown> | null): BillRidersResult {
  const count = (key: string) => (typeof result?.[key] === "number" ? result[key] : 0);
  const refused = result?.["refused"];
  return {
    billed: count("billed"),
    nothingOwed: count("nothing_owed"),
    refused: Array.isArray(refused) ? refused.filter(isRefusedRider) : [],
  };
}
