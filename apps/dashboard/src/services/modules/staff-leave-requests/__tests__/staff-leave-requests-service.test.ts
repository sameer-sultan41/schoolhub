import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  ASSIGNED_ELSEWHERE,
  bulkOutcome,
  NEW_ASSIGNEE_USER_ID,
  SECOND_STAFF_LEAVE_ID,
  STAFF_LEAVE_ID,
  staffLeavePage,
  staffLeaveRecord,
} from "./staff-leave-requests-fixtures";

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

describe("staff-leave-requests-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
  });

  it("pages the caller's queue with awaiting_me, and leaves an unset filter out", async () => {
    const { fetchStaffLeavePage } = await import("../staff-leave-requests-service");
    const page = staffLeavePage([staffLeaveRecord()]);
    mockGet.mockResolvedValue({ data: page.items, meta: { pagination: page.pagination } });

    const result = await fetchStaffLeavePage({
      page: 2,
      pageSize: 10,
      ordering: "start_date",
      status: "pending",
      awaitingMe: true,
    });

    expect(result.items).toEqual([staffLeaveRecord()]);
    const [path, options] = mockGet.mock.calls[0] as [string, { query: Record<string, unknown> }];
    expect(path).toBe("/staff-leave-requests");
    expect(options.query).toEqual({
      page: 2,
      page_size: 10,
      ordering: "start_date",
      status: "pending",
      awaiting_me: true,
    });

    await fetchStaffLeavePage({ page: 1, pageSize: 10, status: "pending" });
    const [, wide] = mockGet.mock.calls[1] as [string, { query: Record<string, unknown> }];
    expect(wide.query).not.toHaveProperty("awaiting_me");
  });

  it("reads one request from its detail path", async () => {
    const { fetchStaffLeaveRequest } = await import("../staff-leave-requests-service");
    mockGet.mockResolvedValue({ data: staffLeaveRecord() });

    await expect(fetchStaffLeaveRequest(STAFF_LEAVE_ID)).resolves.toEqual(staffLeaveRecord());
    expect(mockGet.mock.calls[0]?.[0]).toBe(`/staff-leave-requests/${STAFF_LEAVE_ID}`);
  });

  it("posts a decision to its colon-action with the trimmed note, and none when blank", async () => {
    const { decideStaffLeave } = await import("../staff-leave-requests-service");
    mockPost.mockResolvedValue({ data: staffLeaveRecord({ status: "rejected" }) });

    const decided = await decideStaffLeave(STAFF_LEAVE_ID, "reject", "  Exams week  ");
    expect(decided.status).toBe("rejected");
    expect(mockPost).toHaveBeenCalledWith(`/staff-leave-requests/${STAFF_LEAVE_ID}:reject`, {
      note: "Exams week",
    });

    await decideStaffLeave(STAFF_LEAVE_ID, "approve", "   ");
    expect(mockPost).toHaveBeenLastCalledWith(
      `/staff-leave-requests/${STAFF_LEAVE_ID}:approve`,
      {},
    );
  });

  it("bulk-approves the ids with the note and answers each item's outcome", async () => {
    const { bulkApproveStaffLeave } = await import("../staff-leave-requests-service");
    const results = [
      bulkOutcome(),
      bulkOutcome({
        id: SECOND_STAFF_LEAVE_ID,
        outcome: "refused",
        code: "domain_rule_violation",
        message: ASSIGNED_ELSEWHERE,
      }),
    ];
    mockPost.mockResolvedValue({ data: { results } });

    await expect(
      bulkApproveStaffLeave([STAFF_LEAVE_ID, SECOND_STAFF_LEAVE_ID], "Fine"),
    ).resolves.toEqual(results);
    expect(mockPost).toHaveBeenCalledWith("/staff-leave-requests:bulk-approve", {
      ids: [STAFF_LEAVE_ID, SECOND_STAFF_LEAVE_ID],
      note: "Fine",
    });
  });

  it("reassigns the current step with the assignee and the trimmed reason", async () => {
    const { reassignStaffLeave } = await import("../staff-leave-requests-service");
    mockPost.mockResolvedValue({ data: staffLeaveRecord() });

    await reassignStaffLeave(STAFF_LEAVE_ID, {
      assigneeUserId: NEW_ASSIGNEE_USER_ID,
      reason: " Manager on leave ",
    });
    expect(mockPost).toHaveBeenCalledWith(`/staff-leave-requests/${STAFF_LEAVE_ID}:reassign`, {
      assignee_user_id: NEW_ASSIGNEE_USER_ID,
      reason: "Manager on leave",
    });
  });

  it("decides as administrator with the decision and the note", async () => {
    const { decideStaffLeaveAsAdmin } = await import("../staff-leave-requests-service");
    mockPost.mockResolvedValue({ data: staffLeaveRecord({ status: "approved" }) });

    await decideStaffLeaveAsAdmin(STAFF_LEAVE_ID, { approve: false, note: " Overlaps exams " });
    expect(mockPost).toHaveBeenCalledWith(
      `/staff-leave-requests/${STAFF_LEAVE_ID}:decide-as-admin`,
      { approve: false, note: "Overlaps exams" },
    );
  });
});
