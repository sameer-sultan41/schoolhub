import type { BookIssueStatus, LibraryFineStatus, LibraryFineType } from "@/services";

type BadgeVariant = "primary" | "success" | "warning" | "destructive" | "secondary";

/** Every loan and fine enum value to its message key under `portal.library`. */
export const LOAN_STATUS_LABEL_KEY: Record<BookIssueStatus, `loans.status.${BookIssueStatus}`> = {
  issued: "loans.status.issued",
  overdue: "loans.status.overdue",
  returned: "loans.status.returned",
  lost: "loans.status.lost",
};

export const LOAN_STATUS_BADGE: Record<BookIssueStatus, BadgeVariant> = {
  issued: "primary",
  overdue: "destructive",
  returned: "secondary",
  lost: "warning",
};

export const FINE_TYPE_LABEL_KEY: Record<LibraryFineType, `fines.type.${LibraryFineType}`> = {
  overdue: "fines.type.overdue",
  lost: "fines.type.lost",
  damage: "fines.type.damage",
};

export const FINE_STATUS_LABEL_KEY: Record<LibraryFineStatus, `fines.status.${LibraryFineStatus}`> =
  {
    pending: "fines.status.pending",
    posted: "fines.status.posted",
    paid: "fines.status.paid",
    waived: "fines.status.waived",
  };

export const FINE_STATUS_BADGE: Record<LibraryFineStatus, BadgeVariant> = {
  pending: "warning",
  posted: "primary",
  paid: "success",
  waived: "secondary",
};
