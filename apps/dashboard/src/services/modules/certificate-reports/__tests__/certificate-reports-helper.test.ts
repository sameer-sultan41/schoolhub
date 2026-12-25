import { CERTIFICATE_REPORT_URL_FILTERS } from "../certificate-reports-constant";
import {
  certificateReportDates,
  certificateReportFilename,
  certificateReportProblem,
  isCertificateReportKind,
  isSameCertificateReport,
  toCertificateReportParams,
  toCertificateReportQuery,
} from "../certificate-reports-helper";
import type { CertificateReportFormValues } from "../certificate-reports-type";
import { ISSUER_USER_ID, REPORT_CLASS_ID, REPORT_SECTION_ID } from "./certificate-reports-fixtures";

const FILLED: CertificateReportFormValues = {
  from: "2026-12-01",
  to: "2026-12-21",
  type: "bonafide",
  class: REPORT_CLASS_ID,
  section: REPORT_SECTION_ID,
  issued_by: ISSUER_USER_ID,
};
const DATES = { start_date: "2026-12-01", end_date: "2026-12-21" };

describe("certificate-reports-helper", () => {
  it("knows the four kinds and nothing else", () => {
    expect(isCertificateReportKind("pending-ageing")).toBe(true);
    expect(isCertificateReportKind("toString")).toBe(false);
  });

  it("fills a blank range with the last 30 days, today included", () => {
    expect(certificateReportDates({ from: "", to: "" }, "2026-12-21")).toEqual({
      from: "2026-11-22",
      to: "2026-12-21",
    });
    expect(certificateReportDates(FILLED, "2027-01-31")).toEqual({
      from: FILLED.from,
      to: FILLED.to,
    });
  });

  it.each([
    ["2026-12-21", "2026-12-21", null],
    ["2026-12-21", "2026-12-20", "rangeOrder"],
    ["2025-12-21", "2026-12-21", null],
    ["2025-12-20", "2026-12-21", "rangeTooLong"],
  ])("checks the range %s to %s as the server does", (from, to, problem) => {
    expect(certificateReportProblem("issuance", { from, to })).toBe(problem);
  });

  it("asks nothing of a report without a range", () => {
    expect(certificateReportProblem("pending-ageing", { from: "2026-12-21", to: "" })).toBeNull();
  });

  it.each([
    [
      "issuance" as const,
      {
        ...DATES,
        certificate_type: "bonafide",
        class_id: REPORT_CLASS_ID,
        section_id: REPORT_SECTION_ID,
        issued_by: ISSUER_USER_ID,
      },
    ],
    ["pending-ageing" as const, {}],
    ["revocations" as const, DATES],
    ["template-usage" as const, DATES],
  ])("sends only what the %s report takes", (kind, params) => {
    expect(toCertificateReportParams(toCertificateReportQuery(kind, FILLED))).toEqual(params);
  });

  it("leaves blank filters out", () => {
    const blank = { ...FILLED, type: "", class: "", section: "", issued_by: "" };

    expect(toCertificateReportParams(toCertificateReportQuery("issuance", blank))).toEqual(DATES);
  });

  it("tells a report run again from another one", () => {
    const report = toCertificateReportQuery("issuance", FILLED);
    const sameDates = toCertificateReportQuery("revocations", FILLED);

    expect(isSameCertificateReport(report, { ...report })).toBe(true);
    expect(isSameCertificateReport(report, { ...report, issuedBy: undefined })).toBe(false);
    expect(isSameCertificateReport(sameDates, { ...sameDates, kind: "template-usage" })).toBe(
      false,
    );
  });

  it("names the file after the report and its first day", () => {
    expect(certificateReportFilename(toCertificateReportQuery("revocations", FILLED), "xlsx")).toBe(
      "certificates-revocations-2026-12-01.xlsx",
    );
    expect(certificateReportFilename({ kind: "pending-ageing" }, "csv")).toBe(
      "certificates-pending-ageing.csv",
    );
  });

  it.each([
    ["type", "bonafide", "diploma"],
    ["from", "2026-12-01", "yesterday"],
    ["issued_by", ISSUER_USER_ID, "Sana Malik"],
  ] as const)("reads %s from the URL only when it is valid", (key, valid, invalid) => {
    expect(CERTIFICATE_REPORT_URL_FILTERS[key].isValid(valid)).toBe(true);
    expect(CERTIFICATE_REPORT_URL_FILTERS[key].isValid(invalid)).toBe(false);
  });
});
