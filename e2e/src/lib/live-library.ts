import type { ApiClient, ApiSchemas } from "@schoolhub/api-client";
import { buildLiveBookTitle } from "@/data/live-factories";
import { E2E_LATE_BOOK_TITLE } from "@/lib/seed-constants";

/** What the library live specs share. */

type BookTitle = ApiSchemas["BookTitle"];
type BookCopy = ApiSchemas["BookCopy"];
type BookIssue = ApiSchemas["BookIssue"];
type LibraryFine = ApiSchemas["LibraryFine"];

/** A run-unique title with one available copy. */
export async function createTitleWithCopy(
  client: ApiClient,
): Promise<{ title: BookTitle; copy: BookCopy }> {
  const title = (await client.post<BookTitle>("/book-titles", buildLiveBookTitle())).data;
  const copy = (await client.post<BookCopy>("/book-copies", { book_title_id: title.id })).data;
  return { title, copy };
}

export async function issueCopy(
  client: ApiClient,
  copyId: string,
  memberId: string,
): Promise<BookIssue> {
  return (await client.post<BookIssue>(`/book-copies/${copyId}:issue`, { member_id: memberId }))
    .data;
}

export async function returnLoan(
  client: ApiClient,
  loanId: string,
  condition: ApiSchemas["ReturnConditionEnum"],
): Promise<BookIssue> {
  return (await client.post<BookIssue>(`/book-issues/${loanId}:return`, { condition })).data;
}

/** A student's seeded late loan: the API refuses a past due date, so no spec can make one. */
export async function seededLateLoan(client: ApiClient, studentId: string): Promise<BookIssue> {
  const listed = await client.get<BookIssue[]>("/book-issues", {
    query: { student_id: studentId, status: "overdue", page_size: 100 },
  });
  const loan = listed.data.find((row) => row.book_title === E2E_LATE_BOOK_TITLE);
  if (!loan) {
    throw new Error("every seeded late loan is returned; run manage.py seed_e2e_data again");
  }
  return loan;
}

/** The one fine of a type on a loan. */
export async function fineOnLoan(
  client: ApiClient,
  loanId: string,
  fineType: ApiSchemas["LibraryFineTypeEnum"],
): Promise<LibraryFine> {
  const listed = await client.get<LibraryFine[]>("/library-fines", {
    query: { book_issue_id: loanId, fine_type: fineType },
  });
  const [fine] = listed.data;
  if (!fine) throw new Error(`the returned loan has no ${fineType} fine`);
  return fine;
}
