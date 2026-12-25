import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { FeeInvoiceRecord } from "@/services/modules/fee-invoices";
import { toStudentChargesQueryParams } from "./student-charges-helper";
import type {
  InvoiceStudentChargesInput,
  StudentChargeRecord,
  StudentChargesQuery,
} from "./student-charges-type";

/** The student charges API calls, reached through `Services.studentCharges.*`. */

export async function listStudentCharges(
  query: StudentChargesQuery = {},
): Promise<Page<StudentChargeRecord>> {
  return fetchPage<StudentChargeRecord>(apiClient, endpoints.studentCharges.list, {
    query: toStudentChargesQueryParams(query),
  });
}

/** Forgives a pending charge for good: its month cannot be charged again. */
export async function waiveStudentCharge(id: string, reason: string): Promise<StudentChargeRecord> {
  const { data } = await apiClient.post<StudentChargeRecord>(endpoints.studentCharges.waive(id), {
    reason,
  });
  return data;
}

/** Issues one invoice for the month asked (see `InvoiceStudentChargesInput`), once per
 * `idempotencyKey`; `null` when there is nothing to bill. The server also
 * raises charges not raised yet, so a student with no row can be billed. */
export async function invoiceStudentCharges(
  studentId: string,
  input: InvoiceStudentChargesInput,
  idempotencyKey: string,
): Promise<FeeInvoiceRecord | null> {
  const { data } = await apiClient.post<FeeInvoiceRecord | null>(
    endpoints.studentCharges.invoice(studentId),
    input,
    { idempotencyKey },
  );
  return data;
}
