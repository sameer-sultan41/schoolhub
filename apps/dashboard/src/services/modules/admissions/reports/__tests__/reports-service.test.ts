import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { CAMPAIGN_ID, FUNNEL_ROW, WAITLIST_ROW } from "./reports-fixtures";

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

const JOB_ID = "88888888-8888-4888-8888-888888888888";
const CLASS_ID = "99999999-9999-4999-8999-999999999999";

describe("admission reports service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
  });

  it("fetchReport GETs the kind's own path with only the filters it was given", async () => {
    const { fetchReport } = await import("../reports-service");
    mockGet.mockResolvedValue({
      data: [FUNNEL_ROW],
      meta: { kind: "funnel", row_count: 1 },
      status: 200,
    });

    const run = await fetchReport({
      kind: "funnel",
      campaignId: CAMPAIGN_ID,
      source: "website",
      dateFrom: "2027-01-01",
      dateTo: "2027-01-31",
    });

    expect(mockGet).toHaveBeenCalledWith("/reports/admissions-funnel", {
      query: {
        campaign_id: CAMPAIGN_ID,
        source: "website",
        date_from: "2027-01-01",
        date_to: "2027-01-31",
      },
    });
    expect(run).toEqual({ kind: "funnel", rows: [FUNNEL_ROW] });
  });

  it("fetchReport sends no query parameter for a report with no filters", async () => {
    const { fetchReport } = await import("../reports-service");
    mockGet.mockResolvedValue({ data: [WAITLIST_ROW], meta: {}, status: 200 });

    const run = await fetchReport({ kind: "waitlist" });

    expect(mockGet).toHaveBeenCalledWith("/reports/admissions-waitlist", { query: {} });
    expect(run).toEqual({ kind: "waitlist", rows: [WAITLIST_ROW] });
  });

  it("exportReport POSTs the same filters with a format and answers with the job", async () => {
    const { exportReport } = await import("../reports-service");
    mockPost.mockResolvedValue({
      data: { job_id: JOB_ID, status: "queued" },
      meta: { message: "Report export queued." },
      status: 202,
    });

    const accepted = await exportReport(
      { kind: "application-register", classId: CLASS_ID, stage: "waitlisted" },
      "xlsx",
    );

    expect(mockPost).toHaveBeenCalledWith("/reports/admissions-application-register", {
      class_id: CLASS_ID,
      stage: "waitlisted",
      format: "xlsx",
    });
    expect(accepted).toEqual({ jobId: JOB_ID });
  });

  it("exportReport sends an idempotency key only when given one", async () => {
    const { exportReport } = await import("../reports-service");
    mockPost.mockResolvedValue({ data: { job_id: JOB_ID, status: "queued" }, status: 202 });

    await exportReport({ kind: "funnel" }, "csv", "key-1");

    expect(mockPost).toHaveBeenCalledWith(
      "/reports/admissions-funnel",
      { format: "csv" },
      { idempotencyKey: "key-1" },
    );
  });

  it("fetchExportDownloadUrl asks the admissions export route for the requester's own file", async () => {
    const { fetchExportDownloadUrl } = await import("../reports-service");
    mockPost.mockResolvedValue({
      data: { download_url: "https://storage.test/admissions-funnel.csv" },
      status: 200,
    });

    const url = await fetchExportDownloadUrl(JOB_ID);

    expect(mockPost).toHaveBeenCalledWith(`/reports/admissions-exports/${JOB_ID}:download`);
    expect(url).toBe("https://storage.test/admissions-funnel.csv");
  });
});
