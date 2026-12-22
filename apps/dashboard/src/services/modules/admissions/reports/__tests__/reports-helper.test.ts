import { ApiError } from "@schoolhub/api-client";

import {
  admissionReportFilename,
  admissionReportRowLimit,
  toAdmissionReportParams,
  toAdmissionReportQuery,
} from "../reports-helper";
import type { AdmissionReportFormValues } from "../reports-type";
import { CAMPAIGN_ID } from "./reports-fixtures";

const BLANK: AdmissionReportFormValues = {
  kind: "funnel",
  from: "",
  to: "",
  source: "",
  stage: "",
  campaign: "",
  session: "",
  campus: "",
  class: "",
};

describe("toAdmissionReportQuery", () => {
  it("runs a bare report with no filters and no dates", () => {
    expect(toAdmissionReportQuery(BLANK)).toEqual({ kind: "funnel" });
  });

  it("is null for an unknown kind", () => {
    expect(toAdmissionReportQuery({ ...BLANK, kind: "trial-balance" })).toBeNull();
  });

  it("is null for a range that ends before it starts", () => {
    expect(toAdmissionReportQuery({ ...BLANK, from: "2027-02-01", to: "2027-01-01" })).toBeNull();
  });

  it("keeps a stage only when it is one of the kind's own values", () => {
    const leads = { ...BLANK, kind: "lead-pipeline" };
    expect(toAdmissionReportQuery({ ...leads, stage: "engaged" })?.stage).toBe("engaged");
    // An application status is not a lead stage: the server would refuse it with a 400.
    expect(toAdmissionReportQuery({ ...leads, stage: "waitlisted" })?.stage).toBeUndefined();
    const register = { ...BLANK, kind: "application-register" };
    expect(toAdmissionReportQuery({ ...register, stage: "waitlisted" })?.stage).toBe("waitlisted");
  });

  it("drops the filters the kind does not take", () => {
    const query = toAdmissionReportQuery({
      ...BLANK,
      kind: "waitlist",
      from: "2027-01-01",
      to: "2027-01-31",
      source: "website",
      stage: "new",
      campaign: CAMPAIGN_ID,
    });

    expect(query).toEqual({ kind: "waitlist", campaignId: CAMPAIGN_ID });
  });

  it("drops a source that is not an enquiry source", () => {
    expect(toAdmissionReportQuery({ ...BLANK, source: "billboard" })?.source).toBeUndefined();
  });
});

describe("toAdmissionReportParams", () => {
  it("maps the query to the API's snake_case names and leaves the kind to the path", () => {
    expect(
      toAdmissionReportParams({ kind: "funnel", campaignId: CAMPAIGN_ID, dateTo: "2027-01-31" }),
    ).toEqual({ campaign_id: CAMPAIGN_ID, date_to: "2027-01-31" });
  });
});

describe("admissionReportRowLimit", () => {
  it("reads the ceiling from a 422's meta.row_limit", () => {
    const error = new ApiError({
      status: 422,
      code: "domain_rule_violation",
      message: "Too large.",
      url: "/reports/admissions-funnel",
      meta: { row_limit: 1000 },
    });
    expect(admissionReportRowLimit(error)).toBe(1000);
  });

  it("is null for any other error", () => {
    const error = new ApiError({
      status: 400,
      code: "validation_error",
      message: "Bad.",
      url: "/reports/admissions-funnel",
    });
    expect(admissionReportRowLimit(error)).toBeNull();
    expect(admissionReportRowLimit(new Error("boom"))).toBeNull();
  });
});

describe("admissionReportFilename", () => {
  it("names the kind and, when there is one, the end date", () => {
    expect(admissionReportFilename({ kind: "funnel", dateTo: "2027-01-31" }, "xlsx")).toBe(
      "admissions-report-funnel-2027-01-31.xlsx",
    );
    expect(admissionReportFilename({ kind: "waitlist" }, "csv")).toBe(
      "admissions-report-waitlist.csv",
    );
  });
});
