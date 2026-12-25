import type { ApiSchemas } from "@schoolhub/api-client";
import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { ordered, pageOf } from "../list";
import type { MockModule } from "../router";
import type { BookCopy } from "./library";

export type LibraryMember = ApiSchemas["LibraryMember"];
export type LibraryLoan = ApiSchemas["BookIssue"];
export type StaffLibraryFine = ApiSchemas["LibraryFine"];

const STAMP = "2026-12-01T09:00:00Z";
const DUE_ON = "2027-01-08";

export function buildLibraryMember(overrides: Partial<LibraryMember> = {}): LibraryMember {
  return {
    id: uuid(),
    member_type: "student",
    student_id: uuid(),
    user_id: null,
    member_name: "Ayesha Khan",
    member_no: "MEM-000001",
    max_books: 3,
    max_loan_days: 14,
    status: "active",
    joined_on: "2026-12-01",
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  };
}

/** `member`'s open loan of `copy`. */
export function buildLibraryLoan(
  member: LibraryMember,
  copy: BookCopy,
  overrides: Partial<LibraryLoan> = {},
): LibraryLoan {
  return {
    id: uuid(),
    book_copy_id: copy.id,
    accession_no: copy.accession_no ?? "",
    book_title_id: copy.book_title_id,
    book_title: copy.title,
    member_id: member.id,
    member_no: member.member_no,
    member_name: member.member_name,
    student_id: member.student_id ?? null,
    issued_on: "2026-12-25",
    due_on: DUE_ON,
    returned_on: null,
    renewals_count: 0,
    status: "issued",
    condition_on_return: "",
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  };
}

/** A pending fine on `loan`, priced by somebody else. */
export function buildStaffLibraryFine(
  loan: LibraryLoan,
  overrides: Partial<StaffLibraryFine> = {},
): StaffLibraryFine {
  return {
    id: uuid(),
    book_issue_id: loan.id,
    accession_no: loan.accession_no,
    book_title: loan.book_title,
    member_id: loan.member_id,
    member_no: loan.member_no,
    member_name: loan.member_name,
    student_id: loan.student_id,
    fine_type: "damage",
    amount: "250.00",
    status: "pending",
    posted_fine_id: null,
    loan_status: loan.status,
    assessed_by_id: uuid(),
    waived_by_id: null,
    waived_reason: "",
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  };
}

/** What the stubs received, for a spec to assert the request bodies on. */
export interface CirculationRequests {
  issues: unknown[];
  returns: unknown[];
  waivers: unknown[];
}

export function emptyCirculationRequests(): CirculationRequests {
  return { issues: [], returns: [], waivers: [] };
}

export interface CirculationOptions {
  members?: LibraryMember[];
  /** The copies that can be lent; list them in `libraryModule` too, which answers the lookup. */
  copies?: BookCopy[];
  loans?: LibraryLoan[];
  fines?: StaffLibraryFine[];
  /** Why the server refuses every issue. */
  issueRefusal?: string;
  received?: CirculationRequests;
}

const NOT_FOUND = () => fail(404, "Not found.");

/** An `{id}:{action}` path segment. The router captures it whole. */
const splitAction = (segment = "") => segment.split(":");

/** The desk's writes and the members, loans and fines lists. Registered after `libraryModule`. */
export function circulationModule(options: CirculationOptions = {}): MockModule {
  return (api) => {
    const members = options.members ?? [];
    const copies = options.copies ?? [];
    let loans = [...(options.loans ?? [])];
    let fines = [...(options.fines ?? [])];
    const received = options.received ?? emptyCirculationRequests();

    api.get("/library-members", ({ searchParams }) => {
      const memberNo = searchParams.get("member_no");
      const rows = members.filter((row) => !memberNo || row.member_no === memberNo);
      return pageOf(ordered(rows, searchParams.get("ordering") ?? "member_no"), searchParams);
    });

    api.get("/book-issues", ({ searchParams }) => {
      const matches = (key: "book_copy_id" | "member_id" | "status", loan: LibraryLoan) =>
        !searchParams.get(key) || loan[key] === searchParams.get(key);
      const rows = loans.filter(
        (loan) =>
          matches("book_copy_id", loan) && matches("member_id", loan) && matches("status", loan),
      );
      return pageOf(rows, searchParams);
    });

    api.post("/book-copies/:copyAction", (request): MockResponse => {
      const [copyId, action] = splitAction(request.params["copyAction"]);
      const body = request.json() as { member_id: string; due_on?: string };
      const copy = copies.find((row) => row.id === copyId);
      const member = members.find((row) => row.id === body.member_id);
      if (!copy || !member || action !== "issue") return NOT_FOUND();
      received.issues.push(body);
      if (options.issueRefusal) {
        return fail(422, "Validation failed.", {
          code: "domain_rule_violation",
          details: [{ field: "member_id", issue: options.issueRefusal }],
        });
      }
      const loan = buildLibraryLoan(member, copy, { due_on: body.due_on ?? DUE_ON });
      loans = [...loans, loan];
      return ok(loan, { status: 201 });
    });

    api.post("/book-issues/:loanAction", (request): MockResponse => {
      const [loanId, action] = splitAction(request.params["loanAction"]);
      const loan = loans.find((row) => row.id === loanId);
      if (!loan || action !== "return") return NOT_FOUND();
      const body = request.json() as { condition: "good" | "fair" | "damaged" };
      received.returns.push(body);
      const returned: LibraryLoan = {
        ...loan,
        status: "returned",
        returned_on: "2026-12-25",
        condition_on_return: body.condition,
      };
      loans = loans.map((row) => (row.id === loanId ? returned : row));
      return ok(returned);
    });

    api.get("/library-fines", ({ searchParams }) => {
      const status = searchParams.get("status");
      const rows = fines.filter((fine) => !status || fine.status === status);
      return pageOf(rows, searchParams);
    });

    api.post("/library-fines/:fineAction", (request): MockResponse => {
      const [fineId, action] = splitAction(request.params["fineAction"]);
      const fine = fines.find((row) => row.id === fineId);
      if (!fine || (action !== "waive" && action !== "post")) return NOT_FOUND();
      const body = request.json() as { reason?: string } | null;
      if (action === "waive") received.waivers.push(body);
      const settled: StaffLibraryFine =
        action === "waive"
          ? { ...fine, status: "waived", waived_reason: body?.reason ?? "" }
          : { ...fine, status: "posted", posted_fine_id: uuid() };
      fines = fines.map((row) => (row.id === fineId ? settled : row));
      return ok(settled);
    });
  };
}
