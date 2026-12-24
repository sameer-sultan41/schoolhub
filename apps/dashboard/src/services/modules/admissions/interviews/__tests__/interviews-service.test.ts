import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: mockPatch,
      delete: jest.fn(),
      refresh: jest.fn(),
    })),
  };
});

const PAGE_META = { pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 } };
const ID = "4b0c8f8e-1f2a-4c3d-9e8f-0a1b2c3d4e5f";

beforeEach(() => {
  jest.resetModules();
  for (const mock of [mockGet, mockPost, mockPatch]) mock.mockReset();
  mockGet.mockResolvedValue({ data: [], meta: PAGE_META });
  mockPost.mockResolvedValue({ data: { id: ID }, meta: undefined });
  mockPatch.mockResolvedValue({ data: { id: ID } });
});

describe("interviews-service", () => {
  it("lists one day's interviews for an interviewer", async () => {
    const { fetchInterviewPage } = await import("../interviews-service");

    await fetchInterviewPage({ interviewerId: ID, date: "2027-02-01", status: "scheduled" });

    expect(mockGet).toHaveBeenCalledWith("/interviews", {
      query: { status: "scheduled", interviewer: ID, date: "2027-02-01", page_size: 25 },
    });
  });

  it("schedules, reschedules, records and cancels on their own paths", async () => {
    const service = await import("../interviews-service");
    const input = {
      application_id: ID,
      interviewer_id: ID,
      scheduled_at: "2027-02-01T09:00:00Z",
      duration_minutes: 30,
      mode: "in_person" as const,
      location: "Room 4",
    };

    await service.fetchInterview(ID);
    await service.scheduleInterview(input);
    await service.rescheduleInterview(ID, { scheduled_at: "2027-02-02T09:00:00Z" });
    await service.recordInterviewResult(ID, { status: "completed", score: "8.5" });
    await service.cancelInterview(ID);

    expect(mockGet).toHaveBeenCalledWith(`/interviews/${ID}`);
    expect(mockPost).toHaveBeenCalledWith("/interviews", input);
    expect(mockPost).toHaveBeenCalledWith(`/interviews/${ID}:reschedule`, {
      scheduled_at: "2027-02-02T09:00:00Z",
    });
    expect(mockPost).toHaveBeenCalledWith(`/interviews/${ID}:record-result`, {
      status: "completed",
      score: "8.5",
    });
    expect(mockPost).toHaveBeenCalledWith(`/interviews/${ID}:cancel`);
  });
});
