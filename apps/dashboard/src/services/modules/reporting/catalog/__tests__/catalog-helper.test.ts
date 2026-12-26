import { ApiError } from "@schoolhub/api-client";

import type { CatalogFormValues, ReportFilterDefinition } from "@/services";
import {
  byMethod,
  byMethodRun,
  CAMPUS_ID,
  everyFilter,
  gradeDistribution,
  reportFilter,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import {
  readReportFormValues,
  reportArea,
  reportFieldErrors,
  reportFilename,
  reportFormIssues,
  reportRunDates,
  toReportConfig,
} from "../catalog-helper";

function formValues(overrides: Partial<CatalogFormValues> = {}): CatalogFormValues {
  return {
    filters: {},
    period: { name: "this_month", from: "", to: "", date: "" },
    compare: "",
    ...overrides,
  };
}

const custom = (dates: Partial<CatalogFormValues["period"]>) =>
  formValues({ period: { name: "custom", from: "", to: "", date: "", ...dates } });

function read(definition: ReturnType<typeof byMethod>, params: Record<string, string>) {
  return readReportFormValues(definition, {
    filter: (name) => params[name] ?? null,
    period: (part) => params[part] ?? null,
    compare: params["compare"] ?? null,
  });
}

describe("reportArea", () => {
  it("is the first part of the key, or null for one this build does not know", () => {
    expect(reportArea("hr.lop")).toBe("hr");
    expect(reportArea("transport.routes")).toBeNull();
  });
});

describe("readReportFormValues", () => {
  it("keeps what the report takes", () => {
    expect(
      read(byMethod(), {
        campus: CAMPUS_ID,
        name: "custom",
        from: "2026-12-01",
        to: "2026-12-05",
        compare: "previous_year",
      }),
    ).toEqual({
      filters: { campus: CAMPUS_ID },
      period: { name: "custom", from: "2026-12-01", to: "2026-12-05", date: "" },
      compare: "previous_year",
    });
  });

  it("leaves out malformed values and falls back to the default period", () => {
    expect(
      read(byMethod(), { campus: "not-an-id", name: "someday", from: "2026-02-30", compare: "x" }),
    ).toEqual(formValues());
    expect(read(everyFilter(), { member_type: "alien" }).filters).toEqual({});
  });

  it("takes no comparison and no range period where the report has none", () => {
    expect(read(gradeDistribution(), { compare: "previous_year" }).compare).toBe("");
    expect(read(byMethod({ period: "as_of" }), { name: "last_month" }).period.name).toBe("today");
  });

  it("keeps a mistyped number, so the form can say what is wrong with it", () => {
    expect(read(everyFilter(), { threshold: "abc" }).filters).toEqual({ threshold: "abc" });
  });

  it("checks a date filter", () => {
    const definition = byMethod({ filters: [reportFilter("since", { kind: "date" })] });
    expect(read(definition, { since: "2026-12-01" }).filters).toEqual({ since: "2026-12-01" });
    expect(read(definition, { since: "2026-13-01" }).filters).toEqual({});
  });
});

describe("reportFormIssues", () => {
  const threshold = (value: string, limits: Partial<ReportFilterDefinition> = {}) =>
    reportFormIssues(
      byMethod({
        filters: [
          reportFilter("threshold", {
            kind: "decimal",
            minimum: "0",
            maximum: "100",
            decimal_places: 1,
            ...limits,
          }),
        ],
      }),
      formValues({ filters: { threshold: value } }),
    )["filters.threshold"];

  it("asks for a required filter only while it is blank", () => {
    expect(reportFormIssues(gradeDistribution(), formValues())).toEqual({
      "filters.exam": { code: "required" },
    });
    expect(
      reportFormIssues(gradeDistribution(), formValues({ filters: { exam: CAMPUS_ID } })),
    ).toEqual({});
  });

  it.each([
    ["75", undefined],
    ["0", undefined],
    ["100", undefined],
    ["75.5", undefined],
    ["abc", { code: "number" }],
    ["1e2", { code: "number" }],
    ["-1", { code: "numberRange", min: "0", max: "100" }],
    ["100.1", { code: "numberRange", min: "0", max: "100" }],
    ["75.55", { code: "decimalPlaces", count: 1 }],
  ])("checks the number %s", (value, issue) => {
    expect(threshold(value)).toEqual(issue);
  });

  it("checks a filter with only one limit", () => {
    expect(threshold("-1", { maximum: null })).toEqual({ code: "numberMin", min: "0" });
    expect(threshold("500", { maximum: null })).toBeUndefined();
    expect(threshold("101", { minimum: null })).toEqual({ code: "numberMax", max: "100" });
    expect(threshold("-5", { minimum: null })).toBeUndefined();
    expect(threshold("7.55", { decimal_places: null })).toBeUndefined();
  });

  it("checks custom dates", () => {
    const range = byMethod({ max_days: 31 });
    const issue = (dates: Parameters<typeof custom>[0]) =>
      reportFormIssues(range, custom(dates))["period"];

    expect(issue({ from: "2026-12-01" })).toEqual({ code: "datesMissing" });
    expect(issue({ from: "2026-12-02", to: "2026-12-01" })).toEqual({ code: "datesReversed" });
    expect(issue({ from: "2026-12-01", to: "2026-12-31" })).toBeUndefined();
    expect(issue({ from: "2026-12-01", to: "2027-01-01" })).toEqual({
      code: "rangeTooLong",
      count: 31,
    });
    const asOf = byMethod({ period: "as_of" });
    expect(reportFormIssues(asOf, custom({}))["period"]).toEqual({ code: "dateMissing" });
    expect(reportFormIssues(asOf, custom({ date: "2026-12-01" }))).toEqual({});
  });
});

describe("toReportConfig", () => {
  it("sends only what the report takes", () => {
    const values = formValues({
      filters: { campus: CAMPUS_ID, exam: "", stranger: "x" },
      compare: "previous_period",
    });
    expect(toReportConfig(byMethod(), values)).toEqual({
      filters: { campus: CAMPUS_ID },
      period: { name: "this_month" },
      compare: "previous_period",
    });
    expect(toReportConfig(gradeDistribution(), values)).toEqual({ filters: {} });
  });

  it("sends custom dates as the period kind has them", () => {
    const dates = { from: "2026-12-01", to: "2026-12-05", date: "2026-12-09" };
    expect(toReportConfig(byMethod(), custom(dates)).period).toEqual({
      name: "custom",
      start_date: "2026-12-01",
      end_date: "2026-12-05",
    });
    expect(toReportConfig(byMethod({ period: "as_of" }), custom(dates)).period).toEqual({
      name: "custom",
      date: "2026-12-09",
    });
  });
});

describe("the run's dates and file name", () => {
  it("names the file by the report and the dates the server resolved", () => {
    const run = byMethodRun();
    expect(reportFilename("fees.collection-by-method", run, "csv")).toBe(
      "fees-collection-by-method-2026-12-01-to-2026-12-31.csv",
    );
    const asOf = byMethodRun({ filters: { as_of: "2026-12-09" } });
    expect(reportRunDates(asOf)).toEqual({ from: undefined, to: "2026-12-09" });
    expect(reportFilename("fees.budget-variance", asOf, "pdf")).toBe(
      "fees-budget-variance-2026-12-09.pdf",
    );
    expect(reportFilename("library.overdue", byMethodRun({ filters: {} }), "xlsx")).toBe(
      "library-overdue.xlsx",
    );
  });
});

describe("reportFieldErrors", () => {
  const refusal = (code: string, details: { field: string; issue: string }[] = []) =>
    new ApiError({ code, message: "No.", status: 422, url: "/reports", details });

  it("keeps the reasons that belong to a control of this report", () => {
    const error = refusal("domain_rule_violation", [
      { field: "filters.campus", issue: "This choice is not available." },
      { field: "filters.other", issue: "This report has no such filter." },
      { field: "period", issue: "Too long." },
    ]);
    expect(reportFieldErrors(byMethod(), error, "No term.")).toEqual({
      "filters.campus": "This choice is not available.",
      period: "Too long.",
    });
  });

  it("puts a missing term under the period, and ignores any other failure", () => {
    expect(reportFieldErrors(byMethod(), refusal("no_matching_term"), "No term.")).toEqual({
      period: "No term.",
    });
    expect(reportFieldErrors(byMethod(), new Error("x"), "No term.")).toEqual({});
  });
});
