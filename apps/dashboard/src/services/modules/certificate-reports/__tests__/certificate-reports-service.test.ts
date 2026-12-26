import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  ISSUER_USER_ID,
  issuanceRow,
  REPORT_CLASS_ID,
  REPORT_JOB_ID,
} from "./certificate-reports-fixtures";

const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      refresh: jest.fn(),
      downloadBlob: jest.fn(),
    })),
  };
});

const DECEMBER = { startDate: "2026-12-01", endDate: "2026-12-31" };
const ACCEPTED = { data: { job_id: REPORT_JOB_ID, status: "queued" } };

describe("certificate-reports-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
  });

  it("runs a report on its own path and says which one the rows are", async () => {
    const { runCertificateReport } = await import("../certificate-reports-service");
    mockGet.mockResolvedValue({ data: [issuanceRow()], meta: { row_count: 1 } });

    const run = await runCertificateReport({
      kind: "issuance",
      ...DECEMBER,
      category: "bonafide",
      classId: REPORT_CLASS_ID,
      issuedBy: ISSUER_USER_ID,
    });

    expect(run).toEqual({ kind: "issuance", rows: [issuanceRow()] });
    expect(mockGet).toHaveBeenCalledWith("/certificate-reports/issuance", {
      query: {
        start_date: "2026-12-01",
        end_date: "2026-12-31",
        certificate_type: "bonafide",
        class_id: REPORT_CLASS_ID,
        issued_by: ISSUER_USER_ID,
      },
    });
  });

  it("hands back the job of a report too large to show", async () => {
    const { runCertificateReport } = await import("../certificate-reports-service");
    mockGet.mockResolvedValue(ACCEPTED);

    await expect(runCertificateReport({ kind: "pending-ageing" })).resolves.toEqual({
      jobId: REPORT_JOB_ID,
    });
  });

  it("exports with the same filters and the format", async () => {
    const { exportCertificateReport } = await import("../certificate-reports-service");
    mockPost.mockResolvedValue(ACCEPTED);

    await expect(
      exportCertificateReport({ kind: "revocations", ...DECEMBER }, "pdf"),
    ).resolves.toEqual({ jobId: REPORT_JOB_ID });
    expect(mockPost).toHaveBeenCalledWith("/certificate-reports/revocations:export", {
      start_date: "2026-12-01",
      end_date: "2026-12-31",
      format: "pdf",
    });
  });

  it("asks the report's own route for the file", async () => {
    const { fetchCertificateReportDownloadUrl } = await import("../certificate-reports-service");
    mockGet.mockResolvedValue({ data: { download_url: "https://files.test/report.csv" } });

    await expect(fetchCertificateReportDownloadUrl("template-usage", REPORT_JOB_ID)).resolves.toBe(
      "https://files.test/report.csv",
    );
    expect(mockGet).toHaveBeenCalledWith(
      `/certificate-reports/template-usage/exports/${REPORT_JOB_ID}:download`,
    );
  });
});
