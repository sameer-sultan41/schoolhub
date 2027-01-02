import type { ApiSchemas, operations } from "@schoolhub/api-client";

/** The generated wire shape (ADR-0017). */
export type VoucherRecord = ApiSchemas["FeeVoucher"];
export type VoucherStatus = VoucherRecord["status"];
export type VoucherProvider = VoucherRecord["provider"];
/** The generated `?format=` enum (ADR-0017), not a hand-typed copy. */
export type VoucherFormat = NonNullable<
  operations["vouchers_download_retrieve"]["parameters"]["query"]
>["format"];

export interface VouchersQuery {
  student?: string;
  invoice?: string;
  status?: VoucherStatus;
  provider?: VoucherProvider;
  ordering?: string;
  cursor?: string;
  pageSize?: number;
}

/** What issuing a slip takes: the provider, and optionally how many days it stays valid. */
export interface IssueVoucherInput {
  provider: VoucherProvider;
  validityDays?: number | null;
}

/** A billing period with invoices left to collect, and how many; or, with no label, every
 * invoice Bill now made (`charges_only`). */
export type VoucherRunPeriod = ApiSchemas["VoucherRunPeriod"];

/** One period's vouchers for one provider, narrowed to a class and a section when given. */
export interface IssueVoucherRunInput extends IssueVoucherInput {
  academicSessionId: string;
  /** Null for the invoices Bill now made, whatever their labels. */
  periodLabel: string | null;
  classId: string | null;
  sectionId: string | null;
}

/** Why an invoice got no slip. A job's `result` is untyped in the contract, so this follows
 * `SkipReason` in `apps/api/apps/fees_finance/voucher_runs.py`. */
export type VoucherRunSkipReason =
  "open_for_another_amount" | "settled" | "canceled" | "closed_before_printing" | "could_not_issue";

export interface VoucherRunSkip {
  invoice_id: string;
  invoice_no: string;
  reason: VoucherRunSkipReason;
  /** The open voucher that stopped it, when there is one. */
  consumer_number: string | null;
}

/** A finished run's `result`. `skippedInvoices` lists only the first ones; `skipped` counts all. */
export interface VoucherRunResult {
  issued: number;
  reprinted: number;
  skipped: number;
  skippedInvoices: VoucherRunSkip[];
}
