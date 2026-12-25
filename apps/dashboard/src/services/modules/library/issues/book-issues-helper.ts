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

/** Whether an ended loan's fine is still to `"add"` or was `"drafted"` by the server, which drafts
 * one for a lost or damaged book and allows one of each type per loan. Staff are never fined. */
export function endedLoanFine(
  loan: Pick<BookIssueRecord, "status" | "student_id" | "condition_on_return">,
): "add" | "drafted" | undefined {
  if (loan.student_id === null || isOpenLoan(loan.status)) return undefined;
  return loan.status === "lost" || loan.condition_on_return === "damaged" ? "drafted" : "add";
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
