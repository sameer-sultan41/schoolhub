import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  ACCEPTED,
  HR_CAMPUS_ID,
  HR_JOB_ID,
  HR_LEAVE_TYPE_ID,
  HR_STAFF_ID,
  hrAnomalies,
  hrSummary,
  leaveRegisterRow,
  lopRow,
} from "./hr-reports-fixtures";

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

const RANGE = { startDate: "2026-12-01", endDate: "2026-12-31" };

describe("hr-reports-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
  });

  it("runs a report inline on its kind's path, sending only the filters it was given", async () => {
    const { runHrReport } = await import("../hr-reports-service");
    const row = leaveRegisterRow();
    mockGet.mockResolvedValue({ data: [row], meta: { kind: "leave-register" }, status: 200 });

    const run = await runHrReport({
      kind: "leave-register",
      ...RANGE,
      campusId: HR_CAMPUS_ID,
      leaveTypeId: HR_LEAVE_TYPE_ID,
    });

    expect(mockGet).toHaveBeenCalledWith("/hr-reports/leave-register", {
      query: {
        start_date: "2026-12-01",
        end_date: "2026-12-31",
        campus: HR_CAMPUS_ID,
        leave_type: HR_LEAVE_TYPE_ID,
      },
    });
    expect(run).toEqual({ kind: "leave-register", rows: [row] });
  });

  it("hands back the job of a report too large to return inline", async () => {
    const { runHrReport } = await import("../hr-reports-service");
    mockGet.mockResolvedValue(ACCEPTED);

    await expect(runHrReport({ kind: "lop", ...RANGE })).resolves.toEqual({ jobId: HR_JOB_ID });
  });

  it("exports with the same filters and the format, to the kind's :export", async () => {
    const { exportHrReport } = await import("../hr-reports-service");
    mockPost.mockResolvedValue(ACCEPTED);

    const job = await exportHrReport({ kind: "staff-history", staffId: HR_STAFF_ID }, "pdf");

    expect(mockPost).toHaveBeenCalledWith("/hr-reports/staff-history:export", {
      staff: HR_STAFF_ID,
      format: "pdf",
    });
    expect(job).toEqual({ jobId: HR_JOB_ID });
  });

  it("summarises without the staff filter and reads the budget warning from meta", async () => {
    const { summarizeHrReport } = await import("../hr-reports-service");
    const summary = hrSummary();
    mockPost.mockResolvedValue({ data: summary, meta: { budget_warning: true }, status: 200 });

    const result = await summarizeHrReport({
      kind: "absence-calendar",
      ...RANGE,
      staffId: HR_STAFF_ID,
      view: "weekly",
    });

    expect(mockPost).toHaveBeenCalledWith("/hr-reports/absence-calendar:summarize", {
      start_date: "2026-12-01",
      end_date: "2026-12-31",
      view: "weekly",
    });
    expect(result).toEqual({ summary, budgetWarning: true });
  });

  it("reads no budget warning when meta names none", async () => {
    const { summarizeHrReport } = await import("../hr-reports-service");
    mockPost.mockResolvedValue({ data: hrSummary(), meta: undefined, status: 200 });

    const result = await summarizeHrReport({ kind: "lop", ...RANGE });

    expect(result.budgetWarning).toBe(false);
  });

  it("fetches the LOP summary for a range and campus", async () => {
    const { fetchLopSummary } = await import("../hr-reports-service");
    mockGet.mockResolvedValue({ data: [lopRow()], meta: undefined, status: 200 });

    const rows = await fetchLopSummary({ ...RANGE, campusId: HR_CAMPUS_ID });

    expect(mockGet).toHaveBeenCalledWith("/lop-summary", {
      query: { start_date: "2026-12-01", end_date: "2026-12-31", campus: HR_CAMPUS_ID },
    });
    expect(rows).toEqual([lopRow()]);
  });

  it("fetches the anomalies, narrowed to a campus only when one is named", async () => {
    const { fetchHrAnomalies } = await import("../hr-reports-service");
    mockGet.mockResolvedValue({ data: hrAnomalies(), meta: undefined, status: 200 });

    await fetchHrAnomalies({ campusId: HR_CAMPUS_ID });
    await fetchHrAnomalies();

    expect(mockGet).toHaveBeenNthCalledWith(1, "/hr-anomalies", {
      query: { campus: HR_CAMPUS_ID },
    });
    expect(mockGet).toHaveBeenNthCalledWith(2, "/hr-anomalies", { query: undefined });
  });

  it("asks the job's own route for its file's link", async () => {
    const { fetchExportUrl } = await import("../hr-reports-service");
    mockPost.mockResolvedValue({ data: { download_url: "https://files.test/x" }, status: 200 });

    await expect(fetchExportUrl("j1")).resolves.toBe("https://files.test/x");
    expect(mockPost).toHaveBeenCalledWith("/hr-report-exports/j1:download");
  });
});
