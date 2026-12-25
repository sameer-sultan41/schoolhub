import { isOpenLoan } from "@/services/modules/library/issues/book-issues-helper";
import { LIBRARY_FINE_STATUSES, LIBRARY_FINE_TYPES } from "./library-fines-constant";
import type {
  LibraryFineStatus,
  LibraryFineType,
  StaffLibraryFineRecord,
} from "./library-fines-type";

/** The library fines' pure helpers: plain data in, plain data out. */

export function parseLibraryFineStatus(value: string): LibraryFineStatus | undefined {
  return LIBRARY_FINE_STATUSES.find((status) => status === value);
}

export function parseLibraryFineType(value: string): LibraryFineType | undefined {
  return LIBRARY_FINE_TYPES.find((type) => type === value);
}

/** An overdue fine grows each day while its book is out, so the API refuses to post, waive or
 * edit it until the book is returned or marked lost. */
export function isAccruing(
  fine: Pick<StaffLibraryFineRecord, "fine_type" | "status" | "loan_status">,
): boolean {
  return fine.status === "pending" && fine.fine_type === "overdue" && isOpenLoan(fine.loan_status);
}
