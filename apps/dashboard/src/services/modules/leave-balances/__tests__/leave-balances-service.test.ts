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

describe("leave-balances-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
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
