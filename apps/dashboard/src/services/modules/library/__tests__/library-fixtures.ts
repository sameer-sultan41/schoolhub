import { ApiError } from "@schoolhub/api-client";
import type { BookCategoryRecord } from "../categories/categories-type";
import type { BookCopyRecord } from "../copies/copies-type";
import type { StaffLibraryFineRecord } from "../fines/library-fines-type";
import type { BookIssueRecord } from "../issues/book-issues-type";
import type { LibraryMemberRecord } from "../members/members-type";
import type { LibrarySettingsRecord } from "../settings/library-settings-type";
import type { BookTitleRecord } from "../titles/titles-type";

/** Library records as the API returns them, for the service and screen tests. */

export const FICTION_ID = "11111111-1111-4111-8111-111111111111";
export const URDU_ID = "22222222-2222-4222-8222-222222222222";
export const TITLE_ID = "33333333-3333-4333-8333-333333333333";
export const COPY_ID = "44444444-4444-4444-8444-444444444444";
export const MAIN_CAMPUS_ID = "55555555-5555-4555-8555-555555555555";
export const OLD_CAMPUS_ID = "66666666-6666-4666-8666-666666666666";
export const FINE_HEAD_ID = "77777777-7777-4777-8777-777777777777";
export const OLD_HEAD_ID = "88888888-8888-4888-8888-888888888888";
export const MEMBER_ID = "99999999-9999-4999-8999-999999999999";
export const STUDENT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const LOAN_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const FINE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const TIMESTAMPS = { created_at: "2026-12-01T08:00:00Z", updated_at: "2026-12-01T08:00:00Z" };

export function categoryRecord(overrides: Partial<BookCategoryRecord> = {}): BookCategoryRecord {
  return {
    id: FICTION_ID,
    name: "Fiction",
    parent_id: null,
    description: "Novels and stories",
    ...TIMESTAMPS,
    ...overrides,
  };
}

/** "Urdu novels", under Fiction. */
export const urduCategory = () =>
  categoryRecord({ id: URDU_ID, name: "Urdu novels", parent_id: FICTION_ID, description: "" });

export function titleRecord(overrides: Partial<BookTitleRecord> = {}): BookTitleRecord {
  return {
    id: TITLE_ID,
    title: "Pride and Prejudice",
    subtitle: "A Novel",
    authors: "Jane Austen",
    isbn: "9780141439518",
    publisher: "Penguin",
    edition: "2nd",
    publication_year: 2002,
    language: "English",
    book_category_id: FICTION_ID,
    cover_file_id: null,
    cover_url: null,
    description: "A comedy of manners.",
    total_copies: 3,
    available_copies: 2,
    ...TIMESTAMPS,
    ...overrides,
  };
}

export function copyRecord(overrides: Partial<BookCopyRecord> = {}): BookCopyRecord {
  return {
    id: COPY_ID,
    book_title_id: TITLE_ID,
    title: "Pride and Prejudice",
    accession_no: "ACC-000001",
    barcode: "LIB-1",
    campus_id: MAIN_CAMPUS_ID,
    campus_name: "Main Campus",
    shelf_location: "A3",
    purchase_date: "2026-01-15",
    purchase_price: "1250.50",
    condition: "good",
    status: "available",
    ...TIMESTAMPS,
    ...overrides,
  };
}

/** A student member with the school's default student limits. */
export function memberRecord(overrides: Partial<LibraryMemberRecord> = {}): LibraryMemberRecord {
  return {
    id: MEMBER_ID,
    member_type: "student",
    student_id: STUDENT_ID,
    user_id: null,
    member_name: "Ayesha Khan",
    member_no: "MEM-000001",
    max_books: 3,
    max_loan_days: 14,
    status: "active",
    joined_on: "2026-12-01",
    ...TIMESTAMPS,
    ...overrides,
  };
}

/** The member's open loan of `copyRecord`. */
export function loanRecord(overrides: Partial<BookIssueRecord> = {}): BookIssueRecord {
  return {
    id: LOAN_ID,
    book_copy_id: COPY_ID,
    accession_no: "ACC-000001",
    book_title_id: TITLE_ID,
    book_title: "Pride and Prejudice",
    member_id: MEMBER_ID,
    member_no: "MEM-000001",
    member_name: "Ayesha Khan",
    student_id: STUDENT_ID,
    issued_on: "2026-12-10",
    due_on: "2026-12-24",
    returned_on: null,
    renewals_count: 0,
    status: "issued",
    condition_on_return: "",
    ...TIMESTAMPS,
    ...overrides,
  };
}

/** A damage fine the desk priced, waiting to be posted. */
export function fineRecord(
  overrides: Partial<StaffLibraryFineRecord> = {},
): StaffLibraryFineRecord {
  return {
    id: FINE_ID,
    book_issue_id: LOAN_ID,
    accession_no: "ACC-000001",
    book_title: "Pride and Prejudice",
    member_id: MEMBER_ID,
    member_no: "MEM-000001",
    member_name: "Ayesha Khan",
    student_id: STUDENT_ID,
    fine_type: "damage",
    amount: "250.00",
    status: "pending",
    posted_fine_id: null,
    loan_status: "returned",
    assessed_by_id: "librarian-1",
    waived_by_id: null,
    waived_reason: "",
    ...TIMESTAMPS,
    ...overrides,
  };
}

/** An overdue fine still growing: the nightly job's own, on a loan not yet back. */
export const accruingFine = () =>
  fineRecord({
    fine_type: "overdue",
    amount: "40.00",
    loan_status: "overdue",
    assessed_by_id: null,
  });

export function librarySettings(
  overrides: Partial<LibrarySettingsRecord> = {},
): LibrarySettingsRecord {
  return {
    student_max_books: 3,
    staff_max_books: 5,
    student_loan_days: 14,
    staff_loan_days: 30,
    max_renewals: 2,
    overdue_rate_per_day: "0.00",
    grace_days: 0,
    overdue_fine_cap: null,
    blocking_threshold: null,
    reminder_days_before: [2, 0],
    fine_fee_head_id: null,
    accession_pattern: "ACC-{seq:06d}",
    member_no_pattern: "LIB-{seq:05d}",
    fine_fee_head_options: [{ id: FINE_HEAD_ID, code: "LIBFINE", name: "Library fines" }],
    ...overrides,
  };
}

/** What the API answers for a delete it refuses, word for word: no field detail. */
export const TITLE_HAS_COPIES = "This title has copies, so it cannot be deleted.";
export const CATEGORY_HAS_TITLES =
  "Titles still use this category. Move them to another one first.";

export function conflictError(message: string): ApiError {
  return new ApiError({ code: "conflict", message, status: 409, url: "/library", details: [] });
}

export function fieldError(field: string, issue: string, status = 400): ApiError {
  return new ApiError({
    code: status === 422 ? "domain_rule_violation" : "validation_error",
    message: issue,
    status,
    url: "/library",
    details: [{ field, issue }],
  });
}

export function forbiddenError(message: string): ApiError {
  return new ApiError({ code: "permission_denied", message, status: 403, url: "/library" });
}

/** The request left but no answer came back. */
export const networkError = () =>
  new ApiError({ code: "network_error", message: "Offline", status: 0, url: "/library" });

export const serverError = () =>
  new ApiError({ code: "server_error", message: "Boom", status: 500, url: "/library" });
