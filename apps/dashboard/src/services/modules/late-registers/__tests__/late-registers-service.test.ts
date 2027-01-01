import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  SECTION_ID,
  STUDENT_ID,
} from "@/services/modules/student-attendance/__tests__/student-attendance-fixtures";

import {
  LATE_REGISTER_ID,
  lateRegister,
  lateRegisterDetail,
  lateRegisterPage,
} from "./late-registers-fixtures";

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

describe("late-registers-service", () => {
  beforeEach(() => {
    jest.resetModules();
    mockGet.mockReset();
    mockPost.mockReset();
  });

  it("sends the bulk-mark body with its reason under the given key", async () => {
    const { sendLateRegister } = await import("../late-registers-service");
    mockPost.mockResolvedValue({ data: lateRegister() });

    await sendLateRegister(
      {
        sectionId: SECTION_ID,
        attendanceDate: "2026-10-10",
        periodId: null,
        entries: [{ studentId: STUDENT_ID, status: "late", checkInTime: "08:25" }],
        reason: "The class teacher was away",
      },
      "key-1",
    );

    expect(mockPost).toHaveBeenCalledWith(
      "/late-registers",
      {
        section_id: SECTION_ID,
        attendance_date: "2026-10-10",
        period_id: null,
        entries: [{ student_id: STUDENT_ID, status: "late", check_in_time: "08:25" }],
        reason: "The class teacher was away",
      },
      { idempotencyKey: "key-1" },
    );
  });

  it("pages the queue with its filters", async () => {
    const { fetchLateRegisterPage } = await import("../late-registers-service");
    const page = lateRegisterPage([lateRegister()]);
    mockGet.mockResolvedValue({ data: page.items, meta: { pagination: page.pagination } });

    const result = await fetchLateRegisterPage({ pageSize: 25, status: "pending", mine: true });

    expect(result.items).toEqual([lateRegister()]);
    const [path, options] = mockGet.mock.calls[0] as [string, { query: Record<string, unknown> }];
    expect(path).toBe("/late-registers");
    expect(options.query).toMatchObject({ page_size: 25, status: "pending", mine: true });
  });

  it("reads one register whole", async () => {
    const { fetchLateRegister } = await import("../late-registers-service");
    mockGet.mockResolvedValue({ data: lateRegisterDetail() });

    expect((await fetchLateRegister(LATE_REGISTER_ID)).entries).toHaveLength(2);
    expect(mockGet).toHaveBeenCalledWith(`/late-registers/${LATE_REGISTER_ID}`);
  });

  it("decides and withdraws on the colon-actions", async () => {
    const { cancelLateRegister, decideLateRegister } = await import("../late-registers-service");
    mockPost.mockResolvedValue({ data: lateRegister({ status: "approved" }) });

    await decideLateRegister(LATE_REGISTER_ID, "approve", "Seen");
    await cancelLateRegister(LATE_REGISTER_ID);

    expect(mockPost).toHaveBeenNthCalledWith(1, `/late-registers/${LATE_REGISTER_ID}:approve`, {
      review_note: "Seen",
    });
    expect(mockPost).toHaveBeenNthCalledWith(2, `/late-registers/${LATE_REGISTER_ID}:cancel`);
  });
});
