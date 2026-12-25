import type { ApiSchemas } from "@schoolhub/api-client";

/** What another module (transport today) charges one student for one month (`/student-charges`,
 * `fees.charge.*`). */
export type StudentChargeRecord = ApiSchemas["StudentCharge"];
export type StudentChargeStatus = StudentChargeRecord["status"];

export interface StudentChargesQuery {
  status?: StudentChargeStatus;
  search?: string;
  ordering?: string;
  cursor?: string;
  pageSize?: number;
}

/** Bills one student for the month `through` falls in, plus earlier invoiced months that missed a
 * charge. An earlier month never invoiced is left out. */
export type InvoiceStudentChargesInput = ApiSchemas["InvoiceStudentCharges"];
