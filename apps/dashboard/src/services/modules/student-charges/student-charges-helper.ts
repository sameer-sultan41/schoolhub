import type { QueryParams } from "@schoolhub/api-client";

import { FILTER_ALL } from "@/lib/constants";
import { copyMappedFields, todayIsoDate } from "@/lib/helpers";
import { STUDENT_CHARGE_PENDING, STUDENT_CHARGES_QUERY_FIELDS } from "./student-charges-constant";
import type { BillChargesFormValues } from "./student-charges.schema";
import type {
  InvoiceStudentChargesInput,
  StudentChargeRecord,
  StudentChargesQuery,
  StudentChargeStatus,
} from "./student-charges-type";

/** The list's query string: only the filters given are sent. */
export function toStudentChargesQueryParams(query: StudentChargesQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    STUDENT_CHARGES_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

/** A URL filter's picked status, or `undefined` for "all" (no filter sent). */
export function chargeStatusFilter(value: string): StudentChargeStatus | undefined {
  return value === FILTER_ALL ? undefined : (value as StudentChargeStatus);
}

export function isPendingCharge(charge: Pick<StudentChargeRecord, "status">): boolean {
  return charge.status === STUDENT_CHARGE_PENDING;
}

/** The `YYYY-MM` of a `YYYY-MM-DD` date, as a month input holds it. */
const toMonth = (date: string) => date.slice(0, "YYYY-MM".length);

/** The form for one charge's student, session and month, or blank for this month. */
export function defaultBillChargesFormValues(charge?: StudentChargeRecord): BillChargesFormValues {
  return {
    student: charge?.student ?? "",
    academic_session: charge?.academic_session ?? "",
    through: toMonth(charge?.period_start ?? todayIsoDate()),
  };
}

export function buildBillChargesInput(values: BillChargesFormValues): InvoiceStudentChargesInput {
  return { academic_session: values.academic_session, through: `${values.through}-01` };
}
