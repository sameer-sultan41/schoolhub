import { ApiError } from "@schoolhub/api-client";

import type { CatalogFormValues, ReportFilterDefinition } from "@/services";
import {
  byMethod,
  byMethodRun,
  CAMPUS_ID,
  everyFilter,
  EXAM_ID,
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
  staleReportFields,
  toReportConfig,
} from "../catalog-helper";

function formValues(overrides: Partial<CatalogFormValues> = {}): CatalogFormValues {
  return {
    filters: {},
    period: { name: "this_month", from: "", to: "", date: "" },
    compare: "",
    unreadable: [],
    ...overrides,
  };
}

const custom = (dates: Partial<CatalogFormValues["period"]>) =>
  formValues({ period: { name: "custom", from: "", to: "", date: "", ...dates } });

const NOT_FILTERS = new Set(["name", "from", "to", "date", "compare"]);

function read(definition: ReturnType<typeof byMethod>, params: Record<string, string>) {
  return readReportFormValues(definition, {
    filterNames: Object.keys(params).filter((name) => !NOT_FILTERS.has(name)),
    filter: (name) => params[name] ?? null,
    period: (part) => params[part] ?? null,
    compare: params["compare"] ?? null,
  });
}

describe("reportArea", () => {
  it("is the first part of the key, or null for one this build does not know", () => {
    expect(reportArea("hr.lop")).toBe("hr");
    expect(reportArea("transport.fleet-register")).toBe("transport");
    expect(reportArea("website.visits")).toBeNull();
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
      unreadable: [],
    });
  });

  it("takes a missing or blank value as not set", () => {
    expect(read(byMethod(), {})).toEqual(formValues());
    expect(read(byMethod(), { campus: " ", section: " ", from: "", compare: "" })).toEqual(
      formValues(),
    );
  });

  it("names each value it could not read, and leaves its field blank", () => {
    expect(read(byMethod(), { campus: "not-an-id", name: "someday", compare: "x" })).toEqual(
      formValues({ unreadable: ["filters.campus", "period", "compare"] }),
    );
    expect(read(byMethod(), { name: "custom", from: "2026-02-30", to: "2026-03-01" })).toEqual({
      ...custom({ to: "2026-03-01" }),
      unreadable: ["period"],
    });
    expect(read(everyFilter(), { member_type: "alien" })).toEqual(
      formValues({ unreadable: ["filters.member_type"] }),
    );
  });

  it("does not take a period of another kind of report", () => {
    const { period, unreadable } = read(byMethod({ period: "as_of" }), { name: "last_month" });
    expect(period.name).toBe("today");
    expect(unreadable).toEqual(["period"]);
  });

  it("names a filter, a period and a comparison the report does not have", () => {
    const definition = gradeDistribution();
    const values = read(definition, {
      exam: EXAM_ID,
      section: "any",
      name: "last_month",
      compare: "previous_year",
    });
    const stale = ["filters.section", "period", "compare"];
    expect(values).toMatchObject({ filters: { exam: EXAM_ID }, compare: "", unreadable: stale });
    expect(staleReportFields(definition, values)).toEqual(stale);
    expect(read(definition, { from: "2026-12-01" }).unreadable).toEqual(["period"]);
  });

  it("tells a report without a period from one whose period was stored as none", () => {
    expect(read(gradeDistribution(), { name: "" }).unreadable).toEqual([]);

    const values = read(byMethod(), { name: "" });
    expect(values.unreadable).toEqual(["period"]);
    expect(staleReportFields(byMethod(), values)).toEqual([]);
  });

  it("keeps a mistyped number, so the form can say what is wrong with it", () => {
    expect(read(everyFilter(), { threshold: "abc" }).filters).toEqual({ threshold: "abc" });
  });

  it("checks a date filter", () => {
    const definition = byMethod({ filters: [reportFilter("since", { kind: "date" })] });
    expect(read(definition, { since: "2026-12-01" }).filters).toEqual({ since: "2026-12-01" });
    expect(read(definition, { since: "2026-13-01" })).toEqual(
      formValues({ unreadable: ["filters.since"] }),
    );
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

  it("refuses a date the address could not give back", () => {
    const invalid = { code: "dateInvalid" };
    expect(
      reportFormIssues(byMethod(), custom({ from: "2026-12-01", to: "20266-12-05" }))["period"],
    ).toEqual(invalid);
    expect(
      reportFormIssues(byMethod({ period: "as_of" }), custom({ date: "20266-12-05" }))["period"],
    ).toEqual(invalid);
    const since = byMethod({ filters: [reportFilter("since", { kind: "date" })] });
    expect(reportFormIssues(since, formValues({ filters: { since: "20266-12-05" } }))).toEqual({
      "filters.since": invalid,
    });
  });

  it("keeps the report from running while a value could not be read", () => {
    expect(
      reportFormIssues(gradeDistribution(), formValues({ unreadable: ["filters.exam"] })),
    ).toEqual({ "filters.exam": { code: "unreadable" } });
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
