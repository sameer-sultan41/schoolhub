import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { reportSchedule, SCHEDULE_ID, scheduleRun } from "./schedules-fixtures";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockDelete = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: mockPatch,
      delete: mockDelete,
      refresh: jest.fn(),
    })),
  };
});

beforeEach(() => {
  jest.resetModules();
  jest.clearAllMocks();
});

const DETAIL = `/report-schedules/${SCHEDULE_ID}`;

describe("schedules-service", () => {
  it("lists a page by owner and state, and reads one schedule", async () => {
    const { fetchSchedule, fetchSchedulePage } = await import("../schedules-service");
    mockGet.mockResolvedValueOnce({ data: [reportSchedule()] });
    mockGet.mockResolvedValueOnce({ data: reportSchedule() });

    const page = await fetchSchedulePage({ page: 1, pageSize: 25, mine: true, isActive: false });

    expect(page.items).toEqual([reportSchedule()]);
    expect(await fetchSchedule(SCHEDULE_ID)).toEqual(reportSchedule());
    expect(mockGet).toHaveBeenNthCalledWith(1, "/report-schedules", {
      query: {
        page: 1,
        page_size: 25,
        search: undefined,
        ordering: undefined,
        mine: true,
        is_active: false,
      },
    });
    expect(mockGet).toHaveBeenNthCalledWith(2, DETAIL);
  });

  it("creates, changes, pauses, resumes and deletes a schedule", async () => {
    const service = await import("../schedules-service");
    const input = {
      saved_report_id: reportSchedule().saved_report_id,
      frequency: "daily",
      run_at: { time: "07:30" },
      format: "pdf",
      recipients: { user_ids: [], role_ids: ["r1"] },
    } as const;
    const body = { ...input, recipients: { user_ids: [], role_ids: ["r1"] } };
    mockPost.mockResolvedValue({ data: reportSchedule() });
    mockPatch.mockResolvedValue({ data: reportSchedule() });

    await service.createSchedule(body);
    await service.updateSchedule(SCHEDULE_ID, { frequency: "daily" });
    await service.pauseSchedule(SCHEDULE_ID);
    await service.resumeSchedule(SCHEDULE_ID);
    await service.deleteSchedule(SCHEDULE_ID);

    expect(mockPost.mock.calls).toEqual([
      ["/report-schedules", body],
      [`${DETAIL}:pause`],
      [`${DETAIL}:resume`],
    ]);
    expect(mockPatch).toHaveBeenCalledWith(DETAIL, { frequency: "daily" });
    expect(mockDelete).toHaveBeenCalledWith(DETAIL);
  });

  it("reads a schedule's runs, and searches the recipients without a blank search", async () => {
    const { fetchRecipientOptions, fetchRunPage } = await import("../schedules-service");
    mockGet.mockResolvedValueOnce({ data: [scheduleRun()] });
    mockGet.mockResolvedValue({ data: { users: [], roles: [] } });

    expect((await fetchRunPage(SCHEDULE_ID, { page: 3 })).items).toEqual([scheduleRun()]);
    await fetchRecipientOptions("aye");
    await fetchRecipientOptions("");

    expect(mockGet).toHaveBeenNthCalledWith(1, `${DETAIL}/runs`, {
      query: expect.objectContaining({ page: 3 }) as unknown,
    });
    expect(mockGet).toHaveBeenNthCalledWith(2, "/report-schedules/recipient-options", {
      query: { search: "aye" },
    });
    expect(mockGet).toHaveBeenNthCalledWith(3, "/report-schedules/recipient-options", {
      query: { search: undefined },
    });
  });
});
