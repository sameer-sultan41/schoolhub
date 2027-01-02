import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shape (ADR-0017). */
export type FeeInvoiceRecord = ApiSchemas["FeeInvoice"];
export type FeeInvoiceStatus = FeeInvoiceRecord["status"];
export type FeeInvoiceLineRecord = FeeInvoiceRecord["lines"][number];

export interface FeeInvoicesQuery {
  studentId?: string;
  academicSessionId?: string;
  feeStructureId?: string;
  status?: FeeInvoiceStatus;
  periodLabel?: string;
  dueDateGte?: string;
  dueDateLte?: string;
  /** `true`: everything still owing money (the defaulter list); `false`: nothing owing. */
  outstanding?: boolean;
  search?: string;
  ordering?: string;
  cursor?: string;
  pageSize?: number;
}

/** One student's invoice, with the caller's own lines (`POST /fee-invoices`). */
export interface CreateFeeInvoiceInput {
  studentId: string;
  academicSessionId: string;
  title: string;
  dueDate: string;
  lines: { feeHeadId: string; description: string; amount: string }[];
}

/** Exactly one of `periodStart` (a calendar month) or `termId` names the period. */
export interface GenerateInvoicesInput {
  feeStructureId: string;
  periodStart?: string | null;
  termId?: string | null;
}

/** The `202` of `:generate`: the job to poll. */
export interface GenerateInvoicesAccepted {
  jobId: string;
}

/** A finished generation job's `result` (`services.generate_invoices`): invoices raised and
 * students already billed for the period. */
export interface GenerateInvoicesResult {
  issued: number;
  skipped: number;
}

/** What a run could not bill, from the module that would have charged for it
 * (`charge_sources.RunWarning`). A new source or code is a plain string here. */
export interface GenerateInvoicesWarning {
  source: string;
  code: string;
  /** The students it concerns. */
  count: number;
}
