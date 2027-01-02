import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { fetchSignedDownloadUrl } from "@/services/shared/signed-download";
import {
  toIssueVoucherBody,
  toIssueVoucherRunBody,
  toVouchersQueryParams,
} from "./vouchers-helper";
import type {
  IssueVoucherInput,
  IssueVoucherRunInput,
  VoucherFormat,
  VoucherRecord,
  VoucherRunPeriod,
  VouchersQuery,
} from "./vouchers-type";

/** One page of fee vouchers: a guardian's are their own children's, the server decides. */
export async function listVouchers(query: VouchersQuery = {}): Promise<Page<VoucherRecord>> {
  return fetchPage<VoucherRecord>(apiClient, endpoints.vouchers.list, {
    query: toVouchersQueryParams(query),
  });
}

/** A voucher's PDF, streamed with the bearer token (a bare anchor would send none). */
export async function downloadVoucher(id: string, format: VoucherFormat = "pdf"): Promise<Blob> {
  return apiClient.downloadBlob(endpoints.vouchers.download(id), { query: { format } });
}

/**
 * Prints a slip for an invoice's balance (`POST /fee-invoices/{id}/vouchers`,
 * `fees.payment.collect`). The amount, consumer number and due date are the server's; a canceled
 * or settled invoice is a 422 under `fee_invoice`.
 */
export async function issueVoucher(
  invoiceId: string,
  input: IssueVoucherInput,
): Promise<VoucherRecord> {
  const { data } = await apiClient.post<VoucherRecord>(
    endpoints.vouchers.issue(invoiceId),
    toIssueVoucherBody(input),
  );
  return data;
}

/** Voids a slip with a required reason (`POST /vouchers/{id}:void`). A paid one is a 422 under `status`. */
export async function voidVoucher(id: string, reason: string): Promise<VoucherRecord> {
  const { data } = await apiClient.post<VoucherRecord>(endpoints.vouchers.void(id), { reason });
  return data;
}

/**
 * Issues and prints one period's vouchers: `202` + a job whose file is one PDF. A family's open
 * voucher for the same amount is printed again, so a second run never bills twice. The
 * `idempotencyKey` makes a double click replay the first answer.
 */
export async function issueVoucherRun(
  input: IssueVoucherRunInput,
  idempotencyKey: string,
): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(
    endpoints.vouchers.issueRun,
    toIssueVoucherRunBody(input),
    { idempotencyKey },
  );
  return { jobId: data.job_id };
}

/** The session's periods with invoices left to collect, newest first. Labels are exact text. */
export async function fetchVoucherRunPeriods(
  academicSessionId: string,
): Promise<VoucherRunPeriod[]> {
  const { data } = await apiClient.get<VoucherRunPeriod[]>(endpoints.vouchers.runPeriods, {
    query: { academic_session_id: academicSessionId },
  });
  return data;
}

/** The finished run's file: only the person who asked for it gets a link. */
export async function fetchVoucherRunDownloadUrl(jobId: string): Promise<string> {
  return fetchSignedDownloadUrl(endpoints.vouchers.runDownload(jobId));
}
