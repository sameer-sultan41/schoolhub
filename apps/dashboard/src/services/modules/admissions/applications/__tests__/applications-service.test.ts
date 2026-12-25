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

describe("applications-service", () => {
  it("lists /applications by campaign and channel", async () => {
    const { fetchApplicationPage } = await import("../applications-service");

    await fetchApplicationPage({ campaignId: ID, classId: ID, submittedVia: "public_website" });

    expect(mockGet).toHaveBeenCalledWith("/applications", {
      query: { campaign: ID, class_id: ID, submitted_via: "public_website", page_size: 25 },
    });
  });

  it("drains the applications under review for a picker", async () => {
    const { fetchBookableApplications } = await import("../applications-service");
    const meta = (page: number) => ({
      pagination: { page, page_size: 100, total_count: 101, total_pages: 2 },
    });
    mockGet
      .mockResolvedValueOnce({ data: [{ id: "a" }], meta: meta(1) })
      .mockResolvedValueOnce({ data: [{ id: "b" }], meta: meta(2) });

    const result = await fetchBookableApplications();

    expect(mockGet).toHaveBeenNthCalledWith(2, "/applications", {
      query: { status: "under_review", page_size: 100, page: 2 },
    });
    expect(result).toEqual([{ id: "a" }, { id: "b" }]);
  });

  it("reads, writes and runs an application's actions on their own paths", async () => {
    const service = await import("../applications-service");

    await service.fetchApplication(ID);
    await service.createApplication({
      admission_campaign_id: ID,
      applicant_name: "Ali Khan",
      applicant_dob: "2020-05-01",
      guardian_name: "Sara Khan",
      guardian_phone: "+923001234567",
      class_id: ID,
    });
    await service.updateApplication(ID, { guardian_email: "sara@example.com" });
    await service.reviewApplication(ID, { review_notes: "Complete." });
    await service.withdrawApplication(ID, { reason: "Family moved." });
    await service.reissueApplicationToken(ID);

    expect(mockGet).toHaveBeenCalledWith(`/applications/${ID}`);
    expect(mockPost).toHaveBeenCalledWith(
      "/applications",
      expect.objectContaining({ class_id: ID }),
    );
    expect(mockPatch).toHaveBeenCalledWith(`/applications/${ID}`, {
      guardian_email: "sara@example.com",
    });
    expect(mockPost).toHaveBeenCalledWith(`/applications/${ID}:review`, {
      review_notes: "Complete.",
    });
    expect(mockPost).toHaveBeenCalledWith(`/applications/${ID}:withdraw`, {
      reason: "Family moved.",
    });
    expect(mockPost).toHaveBeenCalledWith(`/applications/${ID}:reissue-token`);
  });

  it("submits and reads the flagged duplicates from meta", async () => {
    mockPost.mockResolvedValue({ data: { id: ID }, meta: { duplicates: ["d1", 7, "d2"] } });
    const { submitApplication } = await import("../applications-service");

    const result = await submitApplication(ID, { override_reason: "Board approved." });

    expect(mockPost).toHaveBeenCalledWith(`/applications/${ID}:submit`, {
      override_reason: "Board approved.",
    });
    expect(result).toEqual({ application: { id: ID }, duplicateIds: ["d1", "d2"] });
  });

  it("reads no duplicates when meta carries none", async () => {
    const { submitApplication } = await import("../applications-service");

    await expect(submitApplication(ID, {})).resolves.toEqual({
      application: { id: ID },
      duplicateIds: [],
    });
  });
});
