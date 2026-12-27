import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  byMethod,
  byMethodRun,
  CAMPUS_ID,
  EXPORT_JOB_ID,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";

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

const KEY = "fees.collection-by-method";

beforeEach(() => {
  jest.resetModules();
  mockGet.mockReset();
  mockPost.mockReset();
});

describe("catalog-service", () => {
  it("reads the catalog and one definition", async () => {
    const { fetchReport, fetchReports } = await import("../catalog-service");
    mockGet.mockResolvedValueOnce({ data: [byMethod()] });
    mockGet.mockResolvedValueOnce({ data: byMethod() });

    expect(await fetchReports()).toEqual([byMethod()]);
    expect(await fetchReport(KEY)).toEqual(byMethod());
    expect(mockGet).toHaveBeenNthCalledWith(1, "/reports");
    expect(mockGet).toHaveBeenNthCalledWith(2, `/reports/${KEY}`);
  });

  it("keeps a key from the address inside its own path segment", async () => {
    const { fetchReport } = await import("../catalog-service");
    mockGet.mockResolvedValue({ data: byMethod() });

    await fetchReport("a/b?c");

    expect(mockGet).toHaveBeenCalledWith("/reports/a%2Fb%3Fc");
  });

  it("searches a filter's choices, leaving out a blank search", async () => {
    const { fetchFilterOptions } = await import("../catalog-service");
    const options = [{ id: CAMPUS_ID, label: "North" }];
    mockGet.mockResolvedValue({ data: options });

    expect(await fetchFilterOptions(KEY, "campus", "nor")).toEqual(options);
    await fetchFilterOptions(KEY, "campus", "");

    expect(mockGet).toHaveBeenNthCalledWith(1, `/reports/${KEY}/filter-options`, {
      query: { filter: "campus", search: "nor" },
    });
    expect(mockGet).toHaveBeenNthCalledWith(2, `/reports/${KEY}/filter-options`, {
      query: { filter: "campus", search: undefined },
    });
  });

  it("reads one choice by its id alone: the API refuses an id with a search", async () => {
    const { fetchFilterOption } = await import("../catalog-service");
    mockGet.mockResolvedValueOnce({ data: [{ id: CAMPUS_ID, label: "North" }] });
    mockGet.mockResolvedValueOnce({ data: [] });

    expect(await fetchFilterOption(KEY, "campus", CAMPUS_ID)).toEqual({
      id: CAMPUS_ID,
      label: "North",
    });
    expect(await fetchFilterOption(KEY, "campus", CAMPUS_ID)).toBeNull();

    const [path, sent] = mockGet.mock.calls[0] as [string, { query: object }];
    expect(path).toBe(`/reports/${KEY}/filter-options`);
    expect(Object.keys(sent.query)).toEqual(["filter", "id"]);
  });

  it("runs a report with its whole configuration", async () => {
    const { runReport } = await import("../catalog-service");
    mockPost.mockResolvedValue({ data: byMethodRun() });
    const config = { filters: {}, period: { name: "this_month" as const } };

    expect(await runReport(KEY, config)).toEqual(byMethodRun());
    expect(mockPost).toHaveBeenCalledWith(`/reports/${KEY}:run`, config);
  });

  it("queues an export without the comparison, under its key", async () => {
    const { exportReport } = await import("../catalog-service");
    mockPost.mockResolvedValue({ data: { job_id: EXPORT_JOB_ID } });

    const accepted = await exportReport(
      KEY,
      { filters: {}, period: { name: "today" }, compare: "previous_year" },
      "xlsx",
      "key-1",
    );

    expect(accepted).toEqual({ jobId: EXPORT_JOB_ID });
    expect(mockPost).toHaveBeenCalledWith(
      `/reports/${KEY}:export`,
      { filters: {}, period: { name: "today" }, format: "xlsx" },
      { idempotencyKey: "key-1" },
    );
  });

  it("asks for a finished export's link", async () => {
    const { fetchExportDownloadUrl } = await import("../catalog-service");
    mockPost.mockResolvedValue({ data: { download_url: "https://storage.test/a.csv" } });

    expect(await fetchExportDownloadUrl(EXPORT_JOB_ID)).toBe("https://storage.test/a.csv");
    expect(mockPost).toHaveBeenCalledWith(`/report-exports/${EXPORT_JOB_ID}:download`);
  });
});
