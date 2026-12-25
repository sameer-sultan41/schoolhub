import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toLibraryQueryParams } from "@/services/shared/library";
import { BOOK_ISSUES_QUERY_FIELDS, OPEN_LOAN_STATUSES } from "./book-issues-constant";
import type {
  BookIssueRecord,
  BookIssuesQuery,
  IssueCopyInput,
  ReturnCondition,
} from "./book-issues-type";

/** The loan API calls, reached through `Services.bookIssues.*`. A caller that sends an
 * `idempotencyKey` generates it and resends the same one only to retry the same request. */

/** One page of `/book-issues`, page-numbered. */
export async function fetchBookIssuePage(query: BookIssuesQuery): Promise<Page<BookIssueRecord>> {
  return fetchPage<BookIssueRecord>(apiClient, endpoints.library.issues.list, {
    query: toLibraryQueryParams(query, BOOK_ISSUES_QUERY_FIELDS),
  });
}

/** A copy's loan while the book is out, or `null`. The API filters by one status at a time, and
 * a copy has at most one open loan. */
export async function fetchOpenLoan(bookCopyId: string): Promise<BookIssueRecord | null> {
  const pages = await Promise.all(
    OPEN_LOAN_STATUSES.map((status) => fetchBookIssuePage({ bookCopyId, status, pageSize: 1 })),
  );
  return pages.flatMap((page) => page.items)[0] ?? null;
}

/** Without an override, the loan runs for the member's own period. */
export async function issueCopy(
  copyId: string,
  { memberId, override }: IssueCopyInput,
  idempotencyKey: string,
): Promise<BookIssueRecord> {
  const { data } = await apiClient.post<BookIssueRecord>(
    endpoints.library.copies.issue(copyId),
    {
      member_id: memberId,
      ...(override && { due_on: override.dueOn, override_reason: override.reason }),
    },
    { idempotencyKey },
  );
  return data;
}

export async function returnLoan(
  id: string,
  condition: ReturnCondition,
  idempotencyKey: string,
): Promise<BookIssueRecord> {
  const { data } = await apiClient.post<BookIssueRecord>(
    endpoints.library.issues.return(id),
    { condition },
    { idempotencyKey },
  );
  return data;
}

export async function renewLoan(id: string, idempotencyKey: string): Promise<BookIssueRecord> {
  const { data } = await apiClient.post<BookIssueRecord>(
    endpoints.library.issues.renew(id),
    undefined,
    { idempotencyKey },
  );
  return data;
}

export async function markLoanLost(id: string): Promise<BookIssueRecord> {
  const { data } = await apiClient.post<BookIssueRecord>(endpoints.library.issues.markLost(id));
  return data;
}
