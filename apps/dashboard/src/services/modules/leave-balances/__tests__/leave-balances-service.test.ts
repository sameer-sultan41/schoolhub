import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { ANNUAL_TYPE_ID, leaveBalance, STAFF_ID } from "@/test-fixtures/hr-leave";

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

const BALANCE_ID = "22222222-aaaa-4bbb-8ccc-000000000001";
const TYPE_ID = "33333333-aaaa-4bbb-8ccc-000000000001";

describe("leave-balances-service", () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockPost.mockReset();
  });

  it("reads one balance from its detail path", async () => {
    const { fetchLeaveBalance } = await import("../leave-balances-service");
    const balance = { id: BALANCE_ID, available_days: 9 };
    mockGet.mockResolvedValue({ data: balance });

    await expect(fetchLeaveBalance(balance.id)).resolves.toEqual(balance);
    expect(mockGet.mock.calls[0]?.[0]).toBe(`/leave-balances/${balance.id}`);
  });

  it("sends HR's list filters under the API's names, and only the ones given", async () => {
    const { fetchLeaveBalancePage } = await import("../leave-balances-service");
    mockGet.mockResolvedValue({ data: [], meta: {} });

    await fetchLeaveBalancePage({ page: 2, pageSize: 25, leaveType: TYPE_ID, year: 2026 });

    expect(mockGet).toHaveBeenCalledWith("/leave-balances", {
      query: { page: 2, page_size: 25, leave_type: TYPE_ID, year: 2026 },
    });
  });

  it("posts a trimmed delta and reason to the balance's :adjust", async () => {
    const { adjustLeaveBalance } = await import("../leave-balances-service");
    mockPost.mockResolvedValue({ data: { id: BALANCE_ID } });

    await adjustLeaveBalance(BALANCE_ID, { delta: " -1.5 ", reason: "  Correction  " });

    expect(mockPost).toHaveBeenCalledWith(`/leave-balances/${BALANCE_ID}:adjust`, {
      delta: "-1.5",
      reason: "Correction",
    });
  });

  it("reads a balance's adjustment history from its own path", async () => {
    const { fetchLeaveBalanceAdjustments } = await import("../leave-balances-service");
    mockGet.mockResolvedValue({ data: [], meta: {} });

    await fetchLeaveBalanceAdjustments(BALANCE_ID, { pageSize: 10 });

    expect(mockGet).toHaveBeenCalledWith(`/leave-balances/${BALANCE_ID}/adjustments`, {
      query: { page_size: 10 },
    });
  });

  it("queues a year close with the year's last day", async () => {
    const { startYearClose } = await import("../leave-balances-service");
    mockPost.mockResolvedValue({ data: { job_id: "job-1", status: "queued" } });

    await expect(startYearClose("2026-03-31")).resolves.toEqual({
      job_id: "job-1",
      status: "queued",
    });
    expect(mockPost).toHaveBeenCalledWith("/leave-balances:year-close", { year_end: "2026-03-31" });
  });

  it("reads one full page, newest year first, with the filters it was given", async () => {
    const { fetchLeaveBalances } = await import("../leave-balances-service");
    mockGet.mockResolvedValue({ data: [leaveBalance()], meta: {} });

    const rows = await fetchLeaveBalances({
      staffId: STAFF_ID,
      leaveTypeId: ANNUAL_TYPE_ID,
      year: 2026,
      mine: true,
    });

    expect(rows).toEqual([leaveBalance()]);
    const [path, options] = mockGet.mock.calls[0] as [string, { query: Record<string, unknown> }];
    expect(path).toBe("/leave-balances");
    expect(options.query).toEqual({
      staff: STAFF_ID,
      leave_type: ANNUAL_TYPE_ID,
      year: 2026,
      mine: "true",
      ordering: "-period_start",
      page_size: 100,
    });
  });

  it("sends no filter it was not given: the server narrows a staff member to their own", async () => {
    const { fetchLeaveBalances } = await import("../leave-balances-service");
    mockGet.mockResolvedValue({ data: [], meta: {} });

    await fetchLeaveBalances();

    const [, options] = mockGet.mock.calls[0] as [string, { query: Record<string, unknown> }];
    expect(options.query).toEqual({ ordering: "-period_start", page_size: 100 });
  });
});
