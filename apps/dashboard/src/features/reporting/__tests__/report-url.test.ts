import { readUrl, reportConfigPath } from "@/features/reporting/run/report-url";
import {
  byMethod,
  CAMPUS_ID,
  EXAM_ID,
  gradeDistribution,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";

const paramsOf = (path: string) => new URLSearchParams(path.split("?")[1]);

describe("reportConfigPath", () => {
  it("opens the report with the saved filters, dates and comparison", () => {
    const path = reportConfigPath("fees.collection-by-method", {
      filters: { campus: CAMPUS_ID, section: null },
      period: { name: "custom", start_date: "2026-11-01", end_date: "2026-11-30" },
      compare: "previous_period",
    });

    expect(path).toBe(
      `/reports/fees.collection-by-method?f_campus=${CAMPUS_ID}&period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period`,
    );
    expect(readUrl(byMethod(), paramsOf(path))).toEqual({
      filters: { campus: CAMPUS_ID },
      period: { name: "custom", from: "2026-11-01", to: "2026-11-30", date: "" },
      compare: "previous_period",
      unreadable: [],
    });
  });

  it("keeps a value that no longer fits, for the page to flag", () => {
    const path = reportConfigPath("fees.collection-by-method", {
      filters: { campus: "old value", section: "gone" },
      period: { name: "this_month" },
    });

    expect(paramsOf(path).get("f_campus")).toBe("old value");
    expect(readUrl(byMethod(), paramsOf(path)).unreadable).toEqual([
      "filters.campus",
      "filters.section",
    ]);
  });

  it.each([null, undefined])("says that no period was stored (%s)", (period) => {
    const params = paramsOf(
      reportConfigPath("exams.grade-distribution", { filters: { exam: EXAM_ID }, period }),
    );

    expect(readUrl(gradeDistribution(), params).unreadable).toEqual([]);
    expect(readUrl(gradeDistribution({ period: "range" }), params).unreadable).toEqual(["period"]);
  });
});
