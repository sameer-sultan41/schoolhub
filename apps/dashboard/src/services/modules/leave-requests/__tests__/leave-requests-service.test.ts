import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  ATTACHMENT_FILE_ID,
  LEAVE_ID,
  leavePage,
  leaveRecord,
  leaveType,
  SICK_TYPE_ID,
} from "./leave-requests-fixtures";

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

describe("leave-requests-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
  });

  it("pages the leave requests by cursor with its filters", async () => {
    const { fetchLeavePage } = await import("../leave-requests-service");
    const page = leavePage([leaveRecord()], { next: "n2" });
    mockGet.mockResolvedValue({ data: page.items, meta: { pagination: page.pagination } });

    const result = await fetchLeavePage({
      cursor: "c1",
      pageSize: 25,
      ordering: "-created_at",
      status: "pending",
      leaveTypeId: SICK_TYPE_ID,
      dateFrom: "2026-10-01",
      dateTo: "2026-10-31",
    });

    expect(result.items).toEqual([leaveRecord()]);
    expect(result.pagination).toMatchObject({ next_cursor: "n2" });
    const [path, options] = mockGet.mock.calls[0] as [string, { query: Record<string, unknown> }];
    expect(path).toBe("/leave-requests");
    expect(options.query).toMatchObject({
      cursor: "c1",
      page_size: 25,
      ordering: "-created_at",
      status: "pending",
      leave_type_id: SICK_TYPE_ID,
      date__gte: "2026-10-01",
      date__lte: "2026-10-31",
    });
  });

  it("reads the leave types by name, in one full page", async () => {
    const { fetchLeaveTypes } = await import("../leave-requests-service");
    mockGet.mockResolvedValue({ data: [leaveType()], meta: {} });

    const types = await fetchLeaveTypes();

    expect(types).toEqual([leaveType()]);
    const [path, options] = mockGet.mock.calls[0] as [string, { query: Record<string, unknown> }];
    expect(path).toBe("/leave-types");
    expect(options.query).toMatchObject({ ordering: "name", page_size: 100 });
  });

  it.each(["approve", "reject"] as const)(
    "posts %s on the colon-action with the step level and the note",
    async (action) => {
      const { decideLeave } = await import("../leave-requests-service");
      mockPost.mockResolvedValue({
        data: leaveRecord({ status: "approved" }),
        meta: { auto_marked_days: 3 },
      });

      const decided = await decideLeave(LEAVE_ID, action, 2, "Seen the medical note");

      expect(mockPost).toHaveBeenCalledWith(`/leave-requests/${LEAVE_ID}:${action}`, {
        level: 2,
        note: "Seen the medical note",
      });
      expect(decided.request.status).toBe("approved");
      expect(decided.autoMarkedDays).toBe(3);
    },
  );

  it("posts only the level without a note, and reads no unsent count", async () => {
    const { decideLeave } = await import("../leave-requests-service");
    mockPost.mockResolvedValue({ data: leaveRecord({ status: "rejected" }), meta: undefined });

    const decided = await decideLeave(LEAVE_ID, "reject", 1);

    expect(mockPost).toHaveBeenCalledWith(`/leave-requests/${LEAVE_ID}:reject`, { level: 1 });
    expect(decided.autoMarkedDays).toBeNull();
  });

  it("submits a request with the attachment only when there is one", async () => {
    const { createLeave } = await import("../leave-requests-service");
    mockPost.mockResolvedValue({ data: leaveRecord(), meta: undefined });
    const base = {
      studentId: "s1",
      leaveTypeId: SICK_TYPE_ID,
      startDate: "2026-11-10",
      endDate: "2026-11-11",
      dayPart: "full" as const,
      reason: "Fever",
    };

    await createLeave({ ...base, attachmentFileId: ATTACHMENT_FILE_ID });
    await createLeave(base);

    expect(mockPost).toHaveBeenNthCalledWith(1, "/leave-requests", {
      student_id: "s1",
      leave_type_id: SICK_TYPE_ID,
      start_date: "2026-11-10",
      end_date: "2026-11-11",
      day_part: "full",
      reason: "Fever",
      attachment_file_id: ATTACHMENT_FILE_ID,
    });
    expect(mockPost.mock.calls[1]?.[1]).not.toHaveProperty("attachment_file_id");
  });

  it("cancels a request through its colon-action", async () => {
    const { cancelLeave } = await import("../leave-requests-service");
    mockPost.mockResolvedValue({ data: leaveRecord({ status: "cancelled" }), meta: undefined });

    const cancelled = await cancelLeave(LEAVE_ID);

    expect(mockPost).toHaveBeenCalledWith(`/leave-requests/${LEAVE_ID}:cancel`);
    expect(cancelled.status).toBe("cancelled");
  });

  it("asks the request's own route for its attachment's signed URL", async () => {
    const { fetchLeaveAttachmentUrl } = await import("../leave-requests-service");
    mockPost.mockResolvedValue({ data: { download_url: "https://signed.test/note.pdf" } });

    const url = await fetchLeaveAttachmentUrl(LEAVE_ID);

    expect(mockPost).toHaveBeenCalledWith(`/leave-requests/${LEAVE_ID}/attachment:download`);
    expect(url).toBe("https://signed.test/note.pdf");
  });
});
