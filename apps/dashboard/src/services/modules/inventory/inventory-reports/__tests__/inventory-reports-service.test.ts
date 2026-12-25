import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { STOCK_VALUATION_ROW } from "./inventory-reports-fixtures";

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
    })),
  };
});

const CAMPUS_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const JOB_ID = "88888888-8888-4888-8888-888888888888";

beforeEach(() => {
  jest.resetModules();
  mockGet.mockReset();
  mockPost.mockReset();
});

describe("inventory-reports-service", () => {
  it("reads a report from its own path, with the server's totals", async () => {
    const { fetchReport } = await import("../inventory-reports-service");
    mockGet.mockResolvedValue({
      data: [STOCK_VALUATION_ROW],
      meta: { kind: "stock-valuation", row_count: 1, totals: { value: "50020.00" } },
    });

    const run = await fetchReport({
      kind: "stock-valuation",
      campusId: CAMPUS_ID,
      asOf: "2026-12-01",
    });

    expect(mockGet).toHaveBeenCalledWith("/inventory/reports/stock-valuation", {
      query: { campus_id: CAMPUS_ID, as_of: "2026-12-01" },
    });
    expect(run).toEqual({
      kind: "stock-valuation",
      rows: [STOCK_VALUATION_ROW],
      totals: { value: "50020.00" },
    });
  });

  it("queues an export with the same filters, a format and its key", async () => {
    const { exportReport } = await import("../inventory-reports-service");
    mockPost.mockResolvedValue({ data: { job_id: JOB_ID, status: "queued" } });

    const accepted = await exportReport(
      { kind: "procurement", dateFrom: "2026-11-01", dateTo: "2026-11-30" },
      "xlsx",
      "key-1",
    );

    expect(mockPost).toHaveBeenCalledWith(
      "/inventory/reports/procurement:export",
      { date_from: "2026-11-01", date_to: "2026-11-30", format: "xlsx" },
      { idempotencyKey: "key-1" },
    );
    expect(accepted).toEqual({ jobId: JOB_ID });
  });

  it("asks the export's own route for the finished file", async () => {
    const { fetchExportDownloadUrl } = await import("../inventory-reports-service");
    mockGet.mockResolvedValue({ data: { download_url: "https://files.example/report.csv" } });

    await expect(fetchExportDownloadUrl(JOB_ID)).resolves.toBe("https://files.example/report.csv");
    expect(mockGet).toHaveBeenCalledWith(`/inventory/report-exports/${JOB_ID}/file`);
  });
});
