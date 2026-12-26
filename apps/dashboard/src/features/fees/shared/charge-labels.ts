import type { StudentChargeStatus } from "@/services";

/** Each charge status to its key in the `fees` namespace, and its badge (L32: exhaustive). */
export const CHARGE_STATUS_LABEL_KEY: Record<StudentChargeStatus, string> = {
  pending: "charges.status.pending",
  invoiced: "charges.status.invoiced",
  covered: "charges.status.covered",
  waived: "charges.status.waived",
  canceled: "charges.status.canceled",
};
export const CHARGE_STATUS_BADGE: Record<
  StudentChargeStatus,
  "primary" | "success" | "warning" | "secondary"
> = {
  pending: "warning",
  invoiced: "success",
  covered: "primary",
  waived: "secondary",
  canceled: "secondary",
};
