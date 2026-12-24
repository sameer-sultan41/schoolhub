import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  ANNUAL_TYPE_ID,
  STAFF_ATTACHMENT_ID,
  STAFF_LEAVE_ID,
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
