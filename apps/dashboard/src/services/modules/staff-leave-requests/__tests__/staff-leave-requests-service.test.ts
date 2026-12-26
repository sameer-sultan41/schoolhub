import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  ANNUAL_TYPE_ID,
  ASSIGNED_ELSEWHERE,
  bulkOutcome,
  NEW_ASSIGNEE_USER_ID,
  SECOND_STAFF_LEAVE_ID,
  STAFF_ATTACHMENT_ID,
  STAFF_LEAVE_ID,
  staffLeavePage,
  staffLeaveRecord,
} from "@/test-fixtures/hr-leave";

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

  it("posts a decision with the step level and the trimmed note, none when blank", async () => {
    const { decideStaffLeave } = await import("../staff-leave-requests-service");
    mockPost.mockResolvedValue({ data: staffLeaveRecord({ status: "rejected" }) });

    const decided = await decideStaffLeave(STAFF_LEAVE_ID, "reject", 2, "  Exams week  ");
    expect(decided.status).toBe("rejected");
    expect(mockPost).toHaveBeenCalledWith(`/staff-leave-requests/${STAFF_LEAVE_ID}:reject`, {
      level: 2,
      note: "Exams week",
    });

    await decideStaffLeave(STAFF_LEAVE_ID, "approve", 1, "   ");
    expect(mockPost).toHaveBeenLastCalledWith(`/staff-leave-requests/${STAFF_LEAVE_ID}:approve`, {
      level: 1,
    });
  });

  it("bulk-approves the items with their levels and answers each outcome", async () => {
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

    const items = [
      { id: STAFF_LEAVE_ID, level: 1 },
      { id: SECOND_STAFF_LEAVE_ID, level: 2 },
    ];

    await expect(bulkApproveStaffLeave(items, "Fine")).resolves.toEqual(results);
    expect(mockPost).toHaveBeenCalledWith("/staff-leave-requests:bulk-approve", {
      items,
      note: "Fine",
    });
  });

  it("reassigns the step with its level, the assignee and the trimmed reason", async () => {
    const { reassignStaffLeave } = await import("../staff-leave-requests-service");
    mockPost.mockResolvedValue({ data: staffLeaveRecord() });

    await reassignStaffLeave(STAFF_LEAVE_ID, {
      level: 2,
      assigneeUserId: NEW_ASSIGNEE_USER_ID,
      reason: " Manager on leave ",
    });
    expect(mockPost).toHaveBeenCalledWith(`/staff-leave-requests/${STAFF_LEAVE_ID}:reassign`, {
      level: 2,
      assignee_user_id: NEW_ASSIGNEE_USER_ID,
      reason: "Manager on leave",
    });
  });

  it("decides as administrator with the step level, the decision and the note", async () => {
    const { decideStaffLeaveAsAdmin } = await import("../staff-leave-requests-service");
    mockPost.mockResolvedValue({ data: staffLeaveRecord({ status: "approved" }) });

    await decideStaffLeaveAsAdmin(STAFF_LEAVE_ID, {
      level: 1,
      approve: false,
      note: " Overlaps exams ",
    });
    expect(mockPost).toHaveBeenCalledWith(
      `/staff-leave-requests/${STAFF_LEAVE_ID}:decide-as-admin`,
      { level: 1, approve: false, note: "Overlaps exams" },
    );
  });

  it("takes approved leave back with the reason", async () => {
    const { revokeStaffLeave } = await import("../staff-leave-requests-service");
    mockPost.mockResolvedValue({ data: staffLeaveRecord({ status: "cancelled" }) });

    await revokeStaffLeave(STAFF_LEAVE_ID, " Came to work ");
    expect(mockPost).toHaveBeenCalledWith(`/staff-leave-requests/${STAFF_LEAVE_ID}:revoke`, {
      reason: "Came to work",
    });
  });

  it("filters the requests by staff member", async () => {
    const { fetchStaffLeavePage } = await import("../staff-leave-requests-service");
    mockGet.mockResolvedValue({
      data: [],
      meta: { pagination: { page: 1, page_size: 10, total_count: 0, total_pages: 1 } },
    });

    await fetchStaffLeavePage({ page: 1, staffId: "staff-1" });
    expect(mockGet).toHaveBeenCalledWith(
      "/staff-leave-requests",
      expect.objectContaining({ query: expect.objectContaining({ staff: "staff-1" }) as unknown }),
    );
  });

  it("pages the requests by number with the status, type and ordering", async () => {
    const { fetchStaffLeavePage } = await import("../staff-leave-requests-service");
    mockGet.mockResolvedValue({
      data: [staffLeaveRecord()],
      meta: { pagination: { page: 2, page_size: 10, total_count: 11, total_pages: 2 } },
    });

    const page = await fetchStaffLeavePage({
      page: 2,
      pageSize: 10,
      ordering: "-start_date",
      status: "pending",
      leaveTypeId: ANNUAL_TYPE_ID,
      mine: true,
    });

    expect(page.items).toEqual([staffLeaveRecord()]);
    expect(page.pagination).toMatchObject({ total_count: 11 });
    const [path, options] = mockGet.mock.calls[0] as [string, { query: Record<string, unknown> }];
    expect(path).toBe("/staff-leave-requests");
    expect(options.query).toEqual({
      page: 2,
      page_size: 10,
      ordering: "-start_date",
      status: "pending",
      leave_type: ANNUAL_TYPE_ID,
      mine: "true",
    });
  });

  it("submits for oneself, naming no staff member, with the attachment only when there is one", async () => {
    const { createStaffLeave } = await import("../staff-leave-requests-service");
    mockPost.mockResolvedValue({ data: staffLeaveRecord(), meta: undefined });
    const base = {
      leaveTypeId: ANNUAL_TYPE_ID,
      startDate: "2099-03-10",
      endDate: "2099-03-10",
      dayPart: "first_half" as const,
      reason: "Clinic visit",
    };

    await createStaffLeave({ ...base, attachmentFileId: STAFF_ATTACHMENT_ID });
    await createStaffLeave(base);

    expect(mockPost).toHaveBeenNthCalledWith(1, "/staff-leave-requests", {
      leave_type_id: ANNUAL_TYPE_ID,
      start_date: "2099-03-10",
      end_date: "2099-03-10",
      day_part: "first_half",
      reason: "Clinic visit",
      attachment_file_id: STAFF_ATTACHMENT_ID,
    });
    const second = mockPost.mock.calls[1]?.[1] as Record<string, unknown>;
    expect(second).not.toHaveProperty("attachment_file_id");
    expect(second).not.toHaveProperty("staff_id");
  });

  it("cancels through the colon-action", async () => {
    const { cancelStaffLeave } = await import("../staff-leave-requests-service");
    mockPost.mockResolvedValue({ data: staffLeaveRecord({ status: "cancelled" }) });

    const cancelled = await cancelStaffLeave(STAFF_LEAVE_ID);

    expect(mockPost).toHaveBeenCalledWith(`/staff-leave-requests/${STAFF_LEAVE_ID}:cancel`);
    expect(cancelled.status).toBe("cancelled");
  });

  it("reads the attachment's signed URL with a GET on the request's own route", async () => {
    const { fetchStaffLeaveAttachmentUrl } = await import("../staff-leave-requests-service");
    mockGet.mockResolvedValue({ data: { download_url: "https://signed.test/note.pdf" } });

    const url = await fetchStaffLeaveAttachmentUrl(STAFF_LEAVE_ID);

    expect(mockGet).toHaveBeenCalledWith(
      `/staff-leave-requests/${STAFF_LEAVE_ID}/attachment:download`,
    );
    expect(url).toBe("https://signed.test/note.pdf");
  });
});
