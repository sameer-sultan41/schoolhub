import {
  downloadVoucher,
  fetchVoucherRunDownloadUrl,
  fetchVoucherRunPeriods,
  issueVoucher,
  issueVoucherRun,
  listVouchers,
  voidVoucher,
} from "./vouchers-service";

export const VouchersService = {
  listVouchers,
  downloadVoucher,
  issueVoucher,
  voidVoucher,
  issueVoucherRun,
  fetchVoucherRunPeriods,
  fetchVoucherRunDownloadUrl,
};
export type {
  IssueVoucherInput,
  IssueVoucherRunInput,
  VoucherFormat,
  VoucherProvider,
  VoucherRecord,
  VoucherRunPeriod,
  VoucherRunResult,
  VoucherRunSkip,
  VoucherStatus,
  VouchersQuery,
} from "./vouchers-type";
