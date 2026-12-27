import {
  byMethod,
  CAMPUS_ID,
  everyFilter,
  gradeDistribution,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import { readResolvedReport } from "../questions-helper";
import type { ResolvedReport } from "../questions-type";

const resolved = (overrides: Partial<ResolvedReport> = {}): ResolvedReport => ({
  report_key: "fees.collection-by-method",
  filters: {},
  period: { name: "last_month" },
  compare: null,
  ...overrides,
});

describe("readResolvedReport", () => {
  it("fills in the filters, custom dates and comparison, with nothing left open", () => {
    const answer = resolved({
      filters: { campus: CAMPUS_ID },
      period: { name: "custom", start_date: "2026-11-01", end_date: "2026-11-15" },
      compare: "previous_year",
    });

    expect(readResolvedReport(byMethod(), answer)).toEqual({
      values: {
        filters: { campus: CAMPUS_ID },
        period: { name: "custom", from: "2026-11-01", to: "2026-11-15", date: "" },
        compare: "previous_year",
        unreadable: [],
      },
      openFields: [],
    });
  });

  it("reads a custom day of a report as of one day", () => {
    const answer = resolved({ period: { name: "custom", date: "2026-11-05" } });

    const { values, openFields } = readResolvedReport(byMethod({ period: "as_of" }), answer);

    expect(values.period).toEqual({ name: "custom", from: "", to: "", date: "2026-11-05" });
    expect(openFields).toEqual([]);
  });

  it("names a null filter and a null period as open", () => {
    const answer = resolved({ filters: { campus: null }, period: null });

    const { values, openFields } = readResolvedReport(byMethod(), answer);

    expect(values.filters).toEqual({});
    expect(openFields).toEqual(["filters.campus", "period"]);
  });

  it("does not call a missing period open in a report without one", () => {
    const answer = resolved({ filters: { exam: null }, period: null });

    expect(readResolvedReport(gradeDistribution(), answer).openFields).toEqual(["filters.exam"]);
  });

  it("keeps a value this build cannot show as unreadable, not as left open", () => {
    const answer = resolved({ filters: { member_type: "visitor" } });

    const { values, openFields } = readResolvedReport(everyFilter(), answer);

    expect(openFields).toEqual([]);
    expect(values).toMatchObject({ filters: {}, unreadable: ["filters.member_type"] });
  });

  it("keeps a filter, period and comparison the report does not have as unreadable", () => {
    const answer = resolved({ filters: { section: CAMPUS_ID }, compare: "previous_year" });
    const definition = byMethod({ period: "none", compare_on: null });

    const { values, openFields } = readResolvedReport(definition, answer);

    expect(openFields).toEqual([]);
    expect(values).toMatchObject({
      filters: {},
      compare: "",
      unreadable: ["filters.section", "period", "compare"],
    });
  });
});
