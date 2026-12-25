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

/** Bills every charge one student owes in a session, up to the month `through` falls in. */
export type InvoiceStudentChargesInput = ApiSchemas["InvoiceStudentCharges"];
