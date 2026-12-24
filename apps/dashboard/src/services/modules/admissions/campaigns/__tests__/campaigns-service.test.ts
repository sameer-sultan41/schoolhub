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

describe("campaigns-service", () => {
  it("lists /admission-campaigns with only the filters given", async () => {
    const { fetchCampaignPage } = await import("../campaigns-service");

    await fetchCampaignPage({ page: 2, pageSize: 10, status: "open", academicSessionId: ID });

    expect(mockGet).toHaveBeenCalledWith("/admission-campaigns", {
      query: { page: 2, page_size: 10, status: "open", academic_session_id: ID },
    });
  });

  it("reads, writes and runs a campaign's lifecycle actions on their own paths", async () => {
    const service = await import("../campaigns-service");
    const input = {
      name: "Admissions 2027",
      academic_session_id: ID,
      start_date: "2027-01-01",
      end_date: "2027-03-31",
    };

    await service.fetchCampaign(ID);
    await service.createCampaign(input);
    await service.updateCampaign(ID, { name: "Renamed" });
    await service.publishCampaign(ID);
    await service.closeCampaign(ID);
    await service.cloneCampaign(ID, { academic_session_id: ID });

    expect(mockGet).toHaveBeenCalledWith(`/admission-campaigns/${ID}`);
    expect(mockPost).toHaveBeenCalledWith("/admission-campaigns", input);
    expect(mockPatch).toHaveBeenCalledWith(`/admission-campaigns/${ID}`, { name: "Renamed" });
    expect(mockPost).toHaveBeenCalledWith(`/admission-campaigns/${ID}:publish`);
    expect(mockPost).toHaveBeenCalledWith(`/admission-campaigns/${ID}:close`);
    expect(mockPost).toHaveBeenCalledWith(`/admission-campaigns/${ID}:clone`, {
      academic_session_id: ID,
    });
  });
});
