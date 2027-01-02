import type { QueryParams } from "@schoolhub/api-client";
import { copyMappedFields } from "@/lib/helpers";
import { FILTER_ALL } from "@/lib/constants";
import {
  VOUCHER_PROVIDERS,
  VOUCHER_RUN_CHARGES_OPTION,
  VOUCHER_RUN_PERIOD_PREFIX,
  VOUCHER_STATUS_VOIDABLE,
  VOUCHER_STATUSES,
  VOUCHERS_QUERY_FIELDS,
} from "./vouchers-constant";
import type {
  IssueVoucherInput,
  IssueVoucherRunInput,
  VoucherProvider,
  VoucherRecord,
  VoucherRunPeriod,
  VoucherRunResult,
  VoucherRunSkip,
  VoucherStatus,
  VouchersQuery,
} from "./vouchers-type";
import type { IssueVoucherFormValues, IssueVoucherRunFormValues } from "./vouchers.schema";

/** The list's query string: only the filters given are sent. */
export function toVouchersQueryParams(query: VouchersQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    VOUCHERS_QUERY_FIELDS,
    (value) => value !== undefined && value !== "" && value !== 0,
    params,
  );
  return params as QueryParams;
}

/** `:issue`'s body: the validity only when one was given (the school's default applies otherwise). */
export function toIssueVoucherBody(input: IssueVoucherInput): Record<string, unknown> {
  const body: Record<string, unknown> = { provider: input.provider };
  if (input.validityDays) body.validity_days = input.validityDays;
  return body;
}

export function buildIssueVoucherInput(values: IssueVoucherFormValues): IssueVoucherInput {
  const days = values.validity_days.trim();
  return { provider: values.provider, validityDays: days ? Number(days) : null };
}

/** The period select's value for one of the periods listed; null for the charge-only invoices. */
export function voucherRunOption(periodLabel: VoucherRunPeriod["period_label"]): string {
  return periodLabel === null
    ? VOUCHER_RUN_CHARGES_OPTION
    : `${VOUCHER_RUN_PERIOD_PREFIX}${periodLabel}`;
}

/** `:issue-run`'s body: a period or the charges, and the class and section only when picked. */
export function toIssueVoucherRunBody(input: IssueVoucherRunInput): Record<string, unknown> {
  return {
    ...toIssueVoucherBody(input),
    academic_session_id: input.academicSessionId,
    ...(input.periodLabel === null ? { charges_only: true } : { period_label: input.periodLabel }),
    ...(input.classId ? { class_id: input.classId } : {}),
    ...(input.sectionId ? { section_id: input.sectionId } : {}),
  };
}

export function buildIssueVoucherRunInput(values: IssueVoucherRunFormValues): IssueVoucherRunInput {
  return {
    ...buildIssueVoucherInput(values),
    academicSessionId: values.academic_session_id,
    periodLabel:
      values.period_label === VOUCHER_RUN_CHARGES_OPTION
        ? null
        : values.period_label.slice(VOUCHER_RUN_PERIOD_PREFIX.length),
    classId: values.class_id || null,
    sectionId: values.section_id || null,
  };
}

/** A run job's `result`, or null when the job recorded none (it stopped before any invoice). */
export function voucherRunResult(result: Record<string, unknown> | null): VoucherRunResult | null {
  if (result === null) return null;
  const count = (key: string) => (typeof result[key] === "number" ? result[key] : 0);
  const skips = result["skipped_invoices"];
  return {
    issued: count("issued"),
    reprinted: count("reprinted"),
    skipped: count("skipped"),
    skippedInvoices: Array.isArray(skips) ? (skips as VoucherRunSkip[]) : [],
  };
}

/** A status filter's URL value as the API's: `undefined` for "all" or a value that is not a status. */
export function voucherStatusFilter(value: string): VoucherStatus | undefined {
  return value === FILTER_ALL ? undefined : VOUCHER_STATUSES.find((status) => status === value);
}

export function voucherProviderFilter(value: string): VoucherProvider | undefined {
  return value === FILTER_ALL
    ? undefined
    : VOUCHER_PROVIDERS.find((provider) => provider === value);
}

/** Whether Void is offered: only on an issued slip. The server refuses a paid one regardless. */
export function canVoidVoucher(voucher: Pick<VoucherRecord, "status">): boolean {
  return voucher.status === VOUCHER_STATUS_VOIDABLE;
}
