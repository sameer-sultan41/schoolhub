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

describe("leads-service", () => {
  it("lists /leads due for a follow-up by a date", async () => {
    const { fetchLeadPage } = await import("../leads-service");

    await fetchLeadPage({ stage: "engaged", owner: ID, followUpBy: "2027-01-31" });

    expect(mockGet).toHaveBeenCalledWith("/leads", {
      query: {
        stage: "engaged",
        owner: ID,
        next_follow_up_at__lte: "2027-01-31",
        page_size: 25,
      },
    });
  });

  it("reads, writes and converts a lead on its own paths", async () => {
    const service = await import("../leads-service");
    const input = { guardian_name: "Sara Khan", phone: "+923001234567", student_name: "Ali" };

    await service.fetchLead(ID);
    await service.createLead(input);
    await service.updateLead(ID, { stage: "lost", lost_reason: "Moved away" });
    await service.convertLead(ID, { admission_campaign_id: ID });

    expect(mockGet).toHaveBeenCalledWith(`/leads/${ID}`);
    expect(mockPost).toHaveBeenCalledWith("/leads", input);
    expect(mockPatch).toHaveBeenCalledWith(`/leads/${ID}`, {
      stage: "lost",
      lost_reason: "Moved away",
    });
    expect(mockPost).toHaveBeenCalledWith(`/leads/${ID}:convert`, { admission_campaign_id: ID });
  });

  it("posts an import file as multipart and returns the job id", async () => {
    mockPost.mockResolvedValue({ data: { job_id: "job-1", status: "queued" } });
    const { triggerLeadImport } = await import("../leads-service");
    const file = new File(["name"], "leads.csv", { type: "text/csv" });

    await expect(triggerLeadImport(file)).resolves.toEqual({ jobId: "job-1" });

    const [path, body] = mockPost.mock.calls[0] as [string, FormData];
    expect(path).toBe("/leads:import");
    expect(body.get("file")).toBe(file);
  });

  it("returns the open duplicate meta.duplicate_of names, and none when it names none", async () => {
    const { createLead } = await import("../leads-service");
    const input = { guardian_name: "Sara Khan", phone: "0300 1234567", student_name: "Ali" };
    const DUPLICATE = "9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f";

    mockPost.mockResolvedValueOnce({ data: { id: ID }, meta: { duplicate_of: DUPLICATE } });
    const flagged = await createLead(input);
    mockPost.mockResolvedValueOnce({ data: { id: ID }, meta: {} });
    const clean = await createLead(input);

    expect(flagged).toEqual({ record: { id: ID }, duplicateOf: DUPLICATE });
    expect(clean).toEqual({ record: { id: ID }, duplicateOf: null });
  });
});
