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

describe("enquiries-service", () => {
  it("lists /enquiries with the API's own filter names", async () => {
    const { fetchEnquiryPage } = await import("../enquiries-service");

    await fetchEnquiryPage({ status: "new", source: "walk_in", campaignId: ID, handledBy: "" });

    expect(mockGet).toHaveBeenCalledWith("/enquiries", {
      query: { status: "new", source: "walk_in", admission_campaign_id: ID, page_size: 25 },
    });
  });

  it("reads, writes, converts and merges an enquiry on its own paths", async () => {
    const service = await import("../enquiries-service");
    const input = { enquirer_name: "Sara Khan", phone: "+923001234567" };

    await service.fetchEnquiry(ID);
    await service.createEnquiry(input);
    await service.updateEnquiry(ID, { status: "contacted" });
    await service.convertEnquiryToLead(ID);
    await service.mergeEnquiry(ID, { drop_id: ID });

    expect(mockGet).toHaveBeenCalledWith(`/enquiries/${ID}`);
    expect(mockPost).toHaveBeenCalledWith("/enquiries", input);
    expect(mockPatch).toHaveBeenCalledWith(`/enquiries/${ID}`, { status: "contacted" });
    expect(mockPost).toHaveBeenCalledWith(`/enquiries/${ID}:convert-to-lead`, {});
    expect(mockPost).toHaveBeenCalledWith(`/enquiries/${ID}:merge`, { drop_id: ID });
  });

  it("returns the open duplicate meta.duplicate_of names, and none when it names none", async () => {
    const { createEnquiry } = await import("../enquiries-service");
    const input = { enquirer_name: "Sara Khan", phone: "0300 1234567" };
    const DUPLICATE = "9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e2f";

    mockPost.mockResolvedValueOnce({ data: { id: ID }, meta: { duplicate_of: DUPLICATE } });
    const flagged = await createEnquiry(input);
    mockPost.mockResolvedValueOnce({ data: { id: ID }, meta: {} });
    const clean = await createEnquiry(input);

    expect(flagged).toEqual({ record: { id: ID }, duplicateOf: DUPLICATE });
    expect(clean).toEqual({ record: { id: ID }, duplicateOf: null });
  });
});
