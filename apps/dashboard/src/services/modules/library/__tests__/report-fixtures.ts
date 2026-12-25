import type { OffsetPagination } from "@schoolhub/types";
import type { LibraryReportKind, LibraryReportRun } from "../reports/reports-type";

/** One row and the totals of each library report, as the API returns them. */

const ONE_PAGE: OffsetPagination = { page: 1, page_size: 10, total_count: 1, total_pages: 1 };

export const REPORT_RUNS: { [K in LibraryReportKind]: Extract<LibraryReportRun, { kind: K }> } = {
  circulation: {
    kind: "circulation",
    rows: [
      {
        month: "2026-12-01",
        member_type: "student",
        class_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        class_name: "Grade 5",
        issues: 12,
        returns: 9,
        lost: 1,
        renewals_of_issued_loans: 4,
      },
    ],
    totals: { issues: 12, returns: 9, lost: 1, renewals_of_issued_loans: 4 },
    pagination: ONE_PAGE,
  },
  overdue: {
    kind: "overdue",
    rows: [
      {
        book_issue_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        book_title: "Emma",
        accession_no: "ACC-000002",
        campus_name: null,
        member_no: "LIB-00007",
        member_name: "Ayesha Khan",
        member_type: "student",
        class_name: "Grade 5",
        issued_on: "2026-11-20",
        due_on: "2026-12-04",
        days_late: 9,
        ageing_bucket: "days_8_30",
        pending_fines: "45.50",
      },
    ],
    totals: {
      overdue_loans: 1,
      ageing: { days_1_7: 0, days_8_30: 1, days_31_plus: 0 },
      fines: {
        pending: { count: 2, amount: "95.50" },
        posted: { count: 0, amount: "0.00" },
        paid: { count: 3, amount: "150.00" },
        waived: { count: 1, amount: "10.00" },
      },
    },
    pagination: ONE_PAGE,
  },
  utilization: {
    kind: "utilization",
    rows: [
      {
        book_title_id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        title: "Emma",
        authors: "Jane Austen",
        book_category_name: "Fiction",
        copies_held: 3,
        issues: 14,
      },
    ],
    totals: {
      total_issues: 14,
      titles_issued: 1,
      idle_titles: 6,
      titles_in_stock: 7,
      copies_in_stock: 21,
      active_students: 0,
      active_student_issues: 0,
      issues_per_active_student: null,
    },
    pagination: ONE_PAGE,
  },
  "stock-audit": {
    kind: "stock-audit",
    rows: [
      {
        stock_audit_id: "99999999-9999-4999-8999-999999999999",
        campus_name: null,
        book_category_name: null,
        closed_on: "2026-12-21",
        expected: 40,
        scanned: 37,
        missing: 3,
        marked_lost: 1,
        marked_withdrawn: 0,
        loss_rate: "0.0750",
      },
    ],
    totals: {
      audits: 1,
      expected: 40,
      scanned: 37,
      missing: 3,
      marked_lost: 1,
      marked_withdrawn: 0,
      loss_rate: "0.0750",
    },
    pagination: ONE_PAGE,
  },
};
