import { LOAN_STATUSES, OPEN_LOAN_STATUSES, RETURN_CONDITIONS } from "./book-issues-constant";
import type { IssueCopyFormValues } from "./book-issues.schema";
import type {
  BookIssueRecord,
  BookIssueStatus,
  DueDateOverride,
  ReturnCondition,
} from "./book-issues-type";

/** The loans' pure helpers: plain data in, plain data out. */

/** A status from the URL, or `undefined` for "all". */
export function parseLoanStatus(value: string): BookIssueStatus | undefined {
  return LOAN_STATUSES.find((status) => status === value);
}

/** The book is still out: issued, or issued and past its due date. */
export function isOpenLoan(status: BookIssueStatus): boolean {
  return OPEN_LOAN_STATUSES.includes(status);
}

/** The charge a loan can take: damage once its copy is back, the price once it is lost. Staff
 * loans are never fined, and an open one is charged only by the overdue rate. */
export function chargeableFineType(
  loan: Pick<BookIssueRecord, "status" | "student_id">,
): "damage" | "lost" | undefined {
  if (loan.student_id === null) return undefined;
  if (loan.status === "returned") return "damage";
  return loan.status === "lost" ? "lost" : undefined;
}

/** The desk form's own due date, or `undefined` for the member's usual one. */
export function toDueDateOverride(
  values: Pick<IssueCopyFormValues, "due_on" | "override_reason">,
): DueDateOverride | undefined {
  return values.due_on
    ? { dueOn: values.due_on, reason: values.override_reason.trim() }
    : undefined;
}

/** The chosen radio as the API's enum. The form's schema has already refused a blank. */
export function toReturnCondition(value: string): ReturnCondition {
  const condition = RETURN_CONDITIONS.find((candidate) => candidate === value);
  if (condition === undefined) throw new Error(`Unknown return condition: ${value}`);
  return condition;
}
