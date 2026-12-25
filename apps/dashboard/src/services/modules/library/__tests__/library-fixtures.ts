import { ApiError } from "@schoolhub/api-client";
import type { BookCategoryRecord } from "../categories/categories-type";
import type { BookCopyRecord } from "../copies/copies-type";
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
    member_no_pattern: "MEM-{seq:06d}",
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

export const serverError = () =>
  new ApiError({ code: "server_error", message: "Boom", status: 500, url: "/library" });
