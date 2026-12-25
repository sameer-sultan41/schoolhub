import type {
  BookIssueStatus,
  LibraryFineStatus,
  LibraryFineType,
  LibraryMemberStatus,
  LibraryMemberType,
} from "@/services";
import type { EnumBadgeVariant } from "./enum-badge";

/** The circulation enums' message keys in the `library` namespace, and their badge variants.
 * Exhaustive records: a value the generated enum gains fails to compile here until labelled. */
export const LOAN_STATUS_LABEL_KEY: Readonly<Record<BookIssueStatus, string>> = {
  issued: "loans.status.issued",
  overdue: "loans.status.overdue",
  returned: "loans.status.returned",
  lost: "loans.status.lost",
};
export const LOAN_STATUS_VARIANT: Readonly<Record<BookIssueStatus, EnumBadgeVariant>> = {
  issued: "info",
  overdue: "warning",
  returned: "success",
  lost: "destructive",
};

export const MEMBER_TYPE_LABEL_KEY: Readonly<Record<LibraryMemberType, string>> = {
  student: "members.type.student",
  staff: "members.type.staff",
};
export const MEMBER_STATUS_LABEL_KEY: Readonly<Record<LibraryMemberStatus, string>> = {
  active: "members.status.active",
  suspended: "members.status.suspended",
  closed: "members.status.closed",
};
export const MEMBER_STATUS_VARIANT: Readonly<Record<LibraryMemberStatus, EnumBadgeVariant>> = {
  active: "success",
  suspended: "warning",
  closed: "secondary",
};

export const FINE_TYPE_LABEL_KEY: Readonly<Record<LibraryFineType, string>> = {
  overdue: "fines.type.overdue",
  lost: "fines.type.lost",
  damage: "fines.type.damage",
};
export const FINE_STATUS_LABEL_KEY: Readonly<Record<LibraryFineStatus, string>> = {
  pending: "fines.status.pending",
  posted: "fines.status.posted",
  paid: "fines.status.paid",
  waived: "fines.status.waived",
};
export const FINE_STATUS_VARIANT: Readonly<Record<LibraryFineStatus, EnumBadgeVariant>> = {
  pending: "warning",
  posted: "info",
  paid: "success",
  waived: "secondary",
};
