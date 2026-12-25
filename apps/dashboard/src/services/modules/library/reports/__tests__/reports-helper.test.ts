import {
  formatShare,
  isReportPeriodValid,
  libraryReportFilename,
  libraryReportKindResets,
  pickReportKind,
  toLibraryReportParams,
  toLibraryReportQuery,
} from "../reports-helper";
import type { LibraryReportFormValues } from "../reports-type";

const FILLED: LibraryReportFormValues = {
  kind: "circulation",
  from: "2026-11-01",
  to: "2026-11-30",
  campus: "m1",
  category: "c1",
  class: "g5",
  member: "student",
  view: "idle",
};

describe("library report helpers", () => {
  it("the dates go together and in order", () => {
    expect(isReportPeriodValid("", "")).toBe(true);
    expect(isReportPeriodValid("2026-11-01", "2026-11-01")).toBe(true);
    expect(isReportPeriodValid("2026-11-01", "")).toBe(false);
    expect(isReportPeriodValid("2026-11-02", "2026-11-01")).toBe(false);
  });

  it.each([
    [
      "circulation",
      {
        start_date: "2026-11-01",
        end_date: "2026-11-30",
        campus_id: "m1",
        category_id: "c1",
        class_id: "g5",
        member_type: "student",
      },
    ],
    ["overdue", { campus_id: "m1", category_id: "c1", class_id: "g5", member_type: "student" }],
    [
      "utilization",
      {
        start_date: "2026-11-01",
        end_date: "2026-11-30",
        campus_id: "m1",
        category_id: "c1",
        view: "idle",
      },
    ],
    [
      "stock-audit",
      {
        start_date: "2026-11-01",
        end_date: "2026-11-30",
        campus_id: "m1",
        category_id: "c1",
      },
    ],
  ] as const)("%s sends only the filters it takes", (kind, params) => {
    const query = toLibraryReportQuery(kind, FILLED);
    if (query === null) throw new Error("expected a query");

    expect(toLibraryReportParams(query)).toEqual(params);
  });

  it("half a period stops the reports that take one, and not the overdue report", () => {
    const half = { ...FILLED, to: "" };

    expect(toLibraryReportQuery("circulation", half)).toBeNull();
    expect(toLibraryReportQuery("overdue", half)).not.toBeNull();
  });

  it("a change of kind blanks the filters the new one ignores", () => {
    expect(libraryReportKindResets("overdue")).toEqual({ from: "", to: "", view: "most_issued" });
    expect(libraryReportKindResets("utilization")).toEqual({ class: "", member: "" });
  });

  it("a kind the viewer may not read falls back to the first they may", () => {
    expect(pickReportKind("circulation", ["overdue"])).toBe("overdue");
    expect(pickReportKind("overdue", ["circulation", "overdue"])).toBe("overdue");
    expect(pickReportKind("overdue", [])).toBeUndefined();
  });

  it("a share is shown as a percentage", () => {
    expect(formatShare("en", "0.0525")).toBe("5.25%");
    expect(formatShare("en", "0.0000")).toBe("0%");
  });

  it("a file is named after its report and the period's end", () => {
    expect(libraryReportFilename({ kind: "overdue" }, "csv")).toBe("library-report-overdue.csv");
    expect(
      libraryReportFilename(
        { kind: "circulation", startDate: "2026-11-01", endDate: "2026-11-30" },
        "xlsx",
      ),
    ).toBe("library-report-circulation-2026-11-30.xlsx");
  });
});
