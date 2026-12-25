import type { ApiSchemas } from "@schoolhub/api-client";
import { uuid } from "@/data/factories";
import { fail, noContent, ok, type MockResponse } from "../envelope";
import { nameOf, ordered, pageOf, type Named } from "../list";
import type { MockModule } from "../router";

export type BookCategory = ApiSchemas["BookCategory"];
export type BookTitle = ApiSchemas["BookTitle"];
export type BookCopy = ApiSchemas["BookCopy"];
export type LibrarySettings = ApiSchemas["LibrarySettings"];

const STAMP = "2026-12-01T09:00:00Z";

export function buildBookCategory(overrides: Partial<BookCategory> = {}): BookCategory {
  return {
    id: uuid(),
    name: "Fiction",
    parent_id: null,
    description: "",
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  };
}

export function buildBookTitle(overrides: Partial<BookTitle> = {}): BookTitle {
  return {
    id: uuid(),
    title: "Pride and Prejudice",
    subtitle: "",
    authors: "Jane Austen",
    isbn: "9780141439518",
    publisher: "",
    edition: "",
    publication_year: null,
    language: "English",
    book_category_id: null,
    cover_file_id: null,
    cover_url: null,
    description: "",
    total_copies: 0,
    available_copies: 0,
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  };
}

export function buildBookCopy(overrides: Partial<BookCopy> = {}): BookCopy {
  return {
    id: uuid(),
    book_title_id: uuid(),
    title: "Pride and Prejudice",
    accession_no: "ACC-000001",
    barcode: "",
    campus_id: null,
    campus_name: null,
    shelf_location: "",
    purchase_date: null,
    purchase_price: null,
    condition: "good",
    status: "available",
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  };
}

/** The server's defaults (`apps/api/apps/library/settings/services.py`). */
export function buildLibrarySettings(overrides: Partial<LibrarySettings> = {}): LibrarySettings {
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
    fine_fee_head_options: [],
    ...overrides,
  };
}

/** What the stubs received, for a spec to assert the request bodies on. */
export interface LibraryRequests {
  titleCreates: unknown[];
  copyCreates: unknown[];
  copyUpdates: unknown[];
  settingsUpdates: unknown[];
}

export function emptyLibraryRequests(): LibraryRequests {
  return { titleCreates: [], copyCreates: [], copyUpdates: [], settingsUpdates: [] };
}

export interface LibraryOptions {
  categories?: BookCategory[];
  titles?: BookTitle[];
  copies?: BookCopy[];
  campuses?: Named[];
  settings?: LibrarySettings;
  received?: LibraryRequests;
}

// The server's sentences, verbatim (`titles/services.py`, `categories/services.py`,
// `copies/services.py` in `apps/api/apps/library/`).
export const TITLE_HAS_COPIES = "This title has copies, so it cannot be deleted.";
const DUPLICATE_ISBN = "Another title already has this ISBN.";
const CATEGORY_HAS_TITLES = "Titles still use this category. Move them to another one first.";
const ISSUED_BY_LOAN_ONLY = "A copy becomes issued only through a loan.";

const NOT_FOUND = () => fail(404, "Not found.");

function has(text: string | undefined, search: string): boolean {
  return (text ?? "").toLowerCase().includes(search);
}

/** `/book-categories`, `/book-titles`, `/book-copies` and `/library-settings`, holding what is
 * written so a list read after a save shows it. */
export function libraryModule(options: LibraryOptions = {}): MockModule {
  return (api) => {
    let categories = [...(options.categories ?? [])];
    let titles = [...(options.titles ?? [])];
    let copies = [...(options.copies ?? [])];
    let settings = options.settings ?? buildLibrarySettings();
    const campuses = options.campuses ?? [];
    const received = options.received ?? emptyLibraryRequests();

    /** The counts are derived from the copies, as the API's are. */
    function withCounts(title: BookTitle): BookTitle {
      const own = copies.filter((copy) => copy.book_title_id === title.id);
      return {
        ...title,
        total_copies: own.length,
        available_copies: own.filter((copy) => copy.status === "available").length,
      };
    }

    api.get("/book-categories", (request) => {
      const params = request.searchParams;
      const search = (params.get("search") ?? "").toLowerCase();
      const parentId = params.get("parent_id");
      const rows = categories.filter(
        (row) => has(row.name, search) && (!parentId || row.parent_id === parentId),
      );
      return pageOf(ordered(rows, params.get("ordering") ?? "name"), params);
    });

    api.post("/book-categories", (request) => {
      const category = buildBookCategory(request.json() as Partial<BookCategory>);
      categories = [...categories, category];
      return ok(category, { status: 201 });
    });

    api.delete("/book-categories/:categoryId", (request): MockResponse => {
      const categoryId = request.params["categoryId"];
      if (titles.some((title) => title.book_category_id === categoryId)) {
        return fail(409, CATEGORY_HAS_TITLES);
      }
      categories = categories.filter((row) => row.id !== categoryId);
      return noContent();
    });

    api.get("/book-titles", (request) => {
      const params = request.searchParams;
      const search = (params.get("search") ?? "").toLowerCase();
      const categoryId = params.get("category_id");
      const available = params.get("available");
      const rows = titles
        .map(withCounts)
        .filter(
          (row) =>
            (has(row.title, search) || has(row.authors, search) || has(row.isbn, search)) &&
            (!categoryId || row.book_category_id === categoryId) &&
            (available === null || row.available_copies > 0 === (available === "true")),
        );
      return pageOf(ordered(rows, params.get("ordering") ?? "title"), params);
    });

    api.get("/book-titles/:titleId", (request) => {
      const match = titles.find((title) => title.id === request.params["titleId"]);
      return match ? ok(withCounts(match)) : NOT_FOUND();
    });

    api.post("/book-titles", (request) => {
      const body = request.json() as Partial<BookTitle>;
      received.titleCreates.push(body);
      if (body.isbn && titles.some((title) => title.isbn === body.isbn)) {
        return fail(400, DUPLICATE_ISBN, { details: [{ field: "isbn", issue: DUPLICATE_ISBN }] });
      }
      const title = buildBookTitle(body);
      titles = [...titles, title];
      return ok(title, { status: 201 });
    });

    api.delete("/book-titles/:titleId", (request): MockResponse => {
      const titleId = request.params["titleId"];
      if (copies.some((copy) => copy.book_title_id === titleId)) return fail(409, TITLE_HAS_COPIES);
      titles = titles.filter((title) => title.id !== titleId);
      return noContent();
    });

    // `POST /book-titles/{id}:merge`: `{id}` is the title that is kept.
    api.post("/book-titles/:titleAction", (request): MockResponse => {
      const [keptId, action] = (request.params["titleAction"] ?? "").split(":");
      const { source_id: sourceId } = request.json() as ApiSchemas["MergeTitle"];
      const kept = titles.find((title) => title.id === keptId);
      if (action !== "merge" || !kept) return NOT_FOUND();
      copies = copies.map((copy) =>
        copy.book_title_id === sourceId
          ? { ...copy, book_title_id: kept.id, title: kept.title }
          : copy,
      );
      titles = titles.filter((title) => title.id !== sourceId);
      return ok(withCounts(kept));
    });

    api.get("/book-copies", (request) => {
      const params = request.searchParams;
      const titleId = params.get("book_title_id");
      const status = params.get("status");
      const code = params.get("code");
      const rows = copies.filter(
        (copy) =>
          (!titleId || copy.book_title_id === titleId) &&
          (!status || copy.status === status) &&
          (!code || copy.barcode === code || copy.accession_no === code),
      );
      return pageOf(ordered(rows, params.get("ordering") ?? "accession_no"), params);
    });

    api.post("/book-copies", (request) => {
      const body = request.json() as Partial<BookCopy>;
      received.copyCreates.push(body);
      const copy = buildBookCopy({
        accession_no: `ACC-${String(copies.length + 1).padStart(6, "0")}`,
        ...body,
        campus_name: nameOf(campuses, body.campus_id),
      });
      copies = [...copies, copy];
      return ok(copy, { status: 201 });
    });

    api.patch("/book-copies/:copyId", (request) => {
      const body = request.json() as Partial<BookCopy>;
      received.copyUpdates.push(body);
      const current = copies.find((copy) => copy.id === request.params["copyId"]);
      if (!current) return NOT_FOUND();
      if (body.status === "issued" && current.status !== "issued") {
        return fail(422, ISSUED_BY_LOAN_ONLY, {
          code: "domain_rule_violation",
          details: [{ field: "status", issue: ISSUED_BY_LOAN_ONLY }],
        });
      }
      const saved = { ...current, ...body };
      copies = copies.map((copy) => (copy.id === current.id ? saved : copy));
      return ok(saved);
    });

    api.get("/library-settings", () => ok(settings));

    api.patch("/library-settings", (request) => {
      const body = request.json() as Partial<LibrarySettings>;
      received.settingsUpdates.push(body);
      settings = { ...settings, ...body };
      return ok(settings);
    });
  };
}
