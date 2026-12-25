"use client";

import { useQuery } from "@tanstack/react-query";

import { fetchAllNumberedPages } from "@/features/portal/fetch-all-pages";
import { queryKeys } from "@/lib/query-client";
import { Services, type BookIssueRecord, type BookIssueStatus } from "@/services";
import { BOOK_ISSUES_QUERY_MODULE } from "@/services/modules/library/issues/book-issues-constant";
import { LIBRARY_FINES_QUERY_MODULE } from "@/services/modules/library/fines/library-fines-constant";

const PAGE_SIZE = 100;

export type LoanListKind = "current" | "past";

/** The API filters by one status at a time, so each list is one read per status. */
const LOAN_STATUSES: Record<LoanListKind, readonly BookIssueStatus[]> = {
  current: ["overdue", "issued"],
  past: ["returned", "lost"],
};

/** The current loans run from the earliest due date, the past ones from the latest loan. */
function compareLoans(kind: LoanListKind, a: BookIssueRecord, b: BookIssueRecord): number {
  return kind === "current"
    ? a.due_on.localeCompare(b.due_on)
    : b.issued_on.localeCompare(a.issued_on);
}

/** One child's loans: the books still out, or the ones that came back or were lost. */
export function useChildLoans(studentId: string, kind: LoanListKind) {
  return useQuery({
    queryKey: queryKeys.list(BOOK_ISSUES_QUERY_MODULE, "child-loans", { studentId, kind }),
    queryFn: async () => {
      const lists = await Promise.all(
        LOAN_STATUSES[kind].map((status) =>
          fetchAllNumberedPages((page) =>
            Services.bookIssues.fetchBookIssuePage({
              studentId,
              status,
              page,
              pageSize: PAGE_SIZE,
            }),
          ),
        ),
      );
      return lists.flat().sort((a, b) => compareLoans(kind, a, b));
    },
  });
}

/** One child's library fines. The server decides which a family may see. */
export function useChildLibraryFines(studentId: string) {
  return useQuery({
    queryKey: queryKeys.list(LIBRARY_FINES_QUERY_MODULE, "child-fines", { studentId }),
    queryFn: () =>
      fetchAllNumberedPages((page) =>
        Services.libraryFines.fetchLibraryFinePage({ studentId, page, pageSize: PAGE_SIZE }),
      ),
  });
}
