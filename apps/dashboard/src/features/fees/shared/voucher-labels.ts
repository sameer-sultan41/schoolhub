import type { VoucherRecord, VoucherRunSkip } from "@/services";

/** Each payment provider's message key under `portal.fees.vouchers.providers` (exhaustive). */
export const VOUCHER_PROVIDER_LABEL_KEY: Record<VoucherRecord["provider"], string> = {
  bank_branch: "vouchers.providers.bank_branch",
  easypaisa: "vouchers.providers.easypaisa",
  jazzcash: "vouchers.providers.jazzcash",
};

/** Each voucher status's message key in the `fees` namespace (the staff invoice page). Exhaustive (L32). */
export const VOUCHER_STATUS_LABEL_KEY: Record<VoucherRecord["status"], string> = {
  issued: "invoices.vouchers.status.issued",
  paid: "invoices.vouchers.status.paid",
  void: "invoices.vouchers.status.void",
  expired: "invoices.vouchers.status.expired",
};

/** Each voucher status's badge variant (exhaustive, L32). */
export const VOUCHER_STATUS_BADGE: Record<
  VoucherRecord["status"],
  "primary" | "success" | "warning" | "destructive" | "secondary"
> = {
  issued: "primary",
  paid: "success",
  void: "secondary",
  expired: "warning",
};

/** Why a print run skipped an invoice, under `fees.payments.vouchers.run` (exhaustive, L32). */
export const VOUCHER_RUN_SKIP_LABEL_KEY: Record<VoucherRunSkip["reason"], string> = {
  open_for_another_amount: "reasons.open_for_another_amount",
  settled: "reasons.settled",
  canceled: "reasons.canceled",
  closed_before_printing: "reasons.closed_before_printing",
  could_not_issue: "reasons.could_not_issue",
};
