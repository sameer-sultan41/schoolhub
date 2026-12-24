import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { historyRowToEvent } from "../staff-history-helper";
import type { StaffHistoryEvent } from "../staff-history-type";

const mockGet = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: jest.fn(),
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      refresh: jest.fn(),
    })),
  };
});

const STAFF_ID = "b1111111-aaaa-4bbb-8ccc-000000000001";
const JOINED: StaffHistoryEvent = {
  kind: "joined",
  date: "2024-08-01",
  detail: { employee_number: "EMP-0042" },
};

describe("staff-history-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
  });

  it("fetches one staff member's timeline", async () => {
    const { fetchStaffHistory } = await import("../staff-history-service");
    mockGet.mockResolvedValue({ data: [JOINED], meta: undefined, status: 200 });

    await expect(fetchStaffHistory(STAFF_ID)).resolves.toEqual([JOINED]);
    expect(mockGet).toHaveBeenCalledWith(`/staff/${STAFF_ID}/history`);
  });

  it("reads a staff-history report row as the timeline's event", () => {
    expect(
      historyRowToEvent({
        kind: "staff-history",
        date: "2024-08-01",
        event: "joined",
        detail: { employee_number: "EMP-0042" },
      }),
    ).toEqual(JOINED);
  });
});
