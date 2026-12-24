import { CERTIFICATE_RENDER_LIMIT_MS } from "../certificate-registry-constant";
import {
  certificateValidity,
  isRenderedBy,
  isRenderOverdue,
  parseRenderJobs,
  toCertificateQueryParams,
  toIssueBody,
} from "../certificate-registry-helper";
import { createCertificateIssueSchema } from "../certificate-registry.schema";
import {
  CERTIFICATE_ID,
  DUPLICATE_ID,
  renderJob,
  renderJobWithout,
  SERIAL,
} from "./certificate-registry-fixtures";

const NOW = Date.parse("2026-12-20T12:00:00Z");

describe("toCertificateQueryParams", () => {
  it("uses the API's name for every filter and leaves blanks out", () => {
    expect(
      toCertificateQueryParams({
        page: 2,
        pageSize: 25,
        ordering: "-issued_at",
        search: "",
        status: "revoked",
        category: "bonafide",
        academicSessionId: "session",
        studentId: "student",
        staffId: "staff",
      }),
    ).toEqual({
      page: 2,
      page_size: 25,
      ordering: "-issued_at",
      status: "revoked",
      certificate_type: "bonafide",
      academic_session_id: "session",
      student_id: "student",
      staff_id: "staff",
    });
  });
});

describe("toIssueBody", () => {
  it("ends the certificate with its last day at the school", () => {
    expect(toIssueBody({ expires_at: "2027-01-31" }, "Asia/Karachi")).toEqual({
      expires_at: "2027-01-31T18:59:59.000Z",
    });
  });

  it("sends no expiry for a blank date", () => {
    expect(toIssueBody({ expires_at: "" }, "Asia/Karachi")).toEqual({});
  });
});

describe("certificateValidity", () => {
  it.each([
    ["issued", null, "issued"],
    ["issued", "2026-12-20T12:00:01Z", "issued"],
    ["issued", "2026-12-20T12:00:00Z", "expired"],
    ["revoked", "2026-12-01T00:00:00Z", "revoked"],
  ] as const)("calls one %s until %s %s", (status, expiresAt, validity) => {
    expect(certificateValidity({ status, expires_at: expiresAt }, NOW)).toBe(validity);
  });
});

describe("isRenderedBy", () => {
  it("is false for a certificate the job names as failed, though the job succeeded", () => {
    expect(isRenderedBy(renderJobWithout(CERTIFICATE_ID), CERTIFICATE_ID)).toBe(false);
    expect(isRenderedBy(renderJobWithout(CERTIFICATE_ID), DUPLICATE_ID)).toBe(true);
  });

  it("is false for one the job ran out of time for", () => {
    const job = renderJob({
      status: "failed",
      result: { failures: [], remaining: [{ certificate_id: CERTIFICATE_ID, serial: SERIAL }] },
    });

    expect(isRenderedBy(job, CERTIFICATE_ID)).toBe(false);
    expect(isRenderedBy(job, DUPLICATE_ID)).toBe(true);
  });

  it("is false when the job broke and left no result", () => {
    expect(isRenderedBy(renderJob({ status: "failed", result: null }), CERTIFICATE_ID)).toBe(false);
  });
});

describe("isRenderOverdue", () => {
  it("turns true once no job can still be running", () => {
    const issued = { issued_at: new Date(NOW).toISOString() };

    expect(isRenderOverdue(issued, NOW + CERTIFICATE_RENDER_LIMIT_MS)).toBe(false);
    expect(isRenderOverdue(issued, NOW + CERTIFICATE_RENDER_LIMIT_MS + 1)).toBe(true);
  });
});

describe("parseRenderJobs", () => {
  it.each([
    [null, {}],
    ["not json", {}],
    ["null", {}],
    ['{"a":"job","b":3}', { a: "job" }],
  ])("reads %s", (stored, jobs) => {
    expect(parseRenderJobs(stored)).toEqual(jobs);
  });
});

describe("createCertificateIssueSchema", () => {
  const schema = createCertificateIssueSchema({ invalidDate: "Enter a valid date." });

  it.each([
    ["", true],
    ["2027-01-31", true],
    ["2027-02-30", false],
  ])("takes %j: %s", (value, isValid) => {
    expect(schema.safeParse({ expires_at: value }).success).toBe(isValid);
  });
});
