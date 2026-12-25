import type { ApiSchemas } from "@schoolhub/api-client";
import { pageOf } from "../list";
import type { MockModule } from "../router";
import { PORTAL_IDS } from "./portal-store";

/** What a family's library page reads. Which rows a guardian may see is the Django suite's job, so
 * a seed here is already what the server would have let through. */

export type PortalLoan = ApiSchemas["BookIssue"];
export type PortalLibraryFine = ApiSchemas["PortalLibraryFine"];
export type PortalCatalogueTitle = ApiSchemas["LibraryCatalogue"];

const MEMBER_ID = "00000000-0000-4000-b000-000000000081";

/** Ayesha's book, on loan and not yet due. */
export function buildPortalLoan(overrides: Partial<PortalLoan> = {}): PortalLoan {
  return {
    id: "00000000-0000-4000-b000-000000000082",
    book_copy_id: "00000000-0000-4000-b000-000000000083",
    accession_no: "ACC-000001",
    book_title_id: "00000000-0000-4000-b000-000000000084",
    book_title: "The Secret Garden",
    member_id: MEMBER_ID,
    member_no: "LIB-00001",
    member_name: "Ayesha Khan",
    student_id: PORTAL_IDS.ayesha,
    issued_on: "2026-11-10",
    due_on: "2026-11-24",
    returned_on: null,
    renewals_count: 0,
    status: "issued",
    condition_on_return: "",
    created_at: "2026-11-10T08:00:00Z",
    updated_at: "2026-11-10T08:00:00Z",
    ...overrides,
  };
}

/** Ayesha's overdue fine, already added to her fees. */
export function buildPortalLibraryFine(
  overrides: Partial<PortalLibraryFine> = {},
): PortalLibraryFine {
  return {
    id: "00000000-0000-4000-b000-000000000085",
    book_issue_id: "00000000-0000-4000-b000-000000000082",
    accession_no: "ACC-000001",
    book_title: "The Secret Garden",
    member_id: MEMBER_ID,
    member_no: "LIB-00001",
    member_name: "Ayesha Khan",
    student_id: PORTAL_IDS.ayesha,
    fine_type: "overdue",
    amount: "60.00",
    status: "posted",
    posted_fine_id: "00000000-0000-4000-b000-000000000086",
    created_at: "2026-11-12T08:00:00Z",
    updated_at: "2026-11-12T08:00:00Z",
    ...overrides,
  };
}

export function buildPortalCatalogueTitle(
  overrides: Partial<PortalCatalogueTitle> = {},
): PortalCatalogueTitle {
  return {
    id: "00000000-0000-4000-b000-000000000087",
    title: "Atlas of the World",
    subtitle: "",
    authors: "M. Rahman",
    category_name: "Geography",
    language: "English",
    cover_url: null,
    available_copies: 2,
    ...overrides,
  };
}

export interface PortalLibraryOptions {
  loans?: PortalLoan[];
  fines?: PortalLibraryFine[];
  titles?: PortalCatalogueTitle[];
}

/**
 * The library reads of a child's portal page: `GET /book-issues` and `GET /library-fines`, both
 * narrowed by `student_id` and `status`, and `GET /library-catalogue?search=`. All three are
 * page-numbered.
 */
export function portalLibraryModule({
  loans = [],
  fines = [],
  titles = [],
}: PortalLibraryOptions = {}): MockModule {
  return (api) => {
    const narrowed = <T extends { student_id: string | null; status: string }>(
      rows: readonly T[],
      params: URLSearchParams,
    ) =>
      rows
        .filter((row) => !params.get("student_id") || row.student_id === params.get("student_id"))
        .filter((row) => !params.get("status") || row.status === params.get("status"));

    api.get("/book-issues", ({ searchParams }) =>
      pageOf(narrowed(loans, searchParams), searchParams),
    );
    api.get("/library-fines", ({ searchParams }) =>
      pageOf(narrowed(fines, searchParams), searchParams),
    );
    api.get("/library-catalogue", ({ searchParams }) => {
      const term = (searchParams.get("search") ?? "").toLowerCase();
      const found = titles.filter((row) =>
        `${row.title} ${row.authors}`.toLowerCase().includes(term),
      );
      return pageOf(found, searchParams);
    });
  };
}
