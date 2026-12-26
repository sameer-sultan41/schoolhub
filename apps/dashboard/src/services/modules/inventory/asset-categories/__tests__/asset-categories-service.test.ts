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

const PAGE_META = { pagination: { page: 1, page_size: 100, total_count: 1, total_pages: 1 } };
const ID = "4b0c8f8e-1f2a-4c3d-9e8f-0a1b2c3d4e5f";

beforeEach(() => {
  jest.resetModules();
  for (const mock of [mockGet, mockPost, mockPatch]) mock.mockReset();
  mockGet.mockResolvedValue({ data: [{ id: ID }], meta: PAGE_META });
  mockPost.mockResolvedValue({ data: { id: ID } });
  mockPatch.mockResolvedValue({ data: { id: ID } });
});

describe("asset-categories-service", () => {
  it("reads the whole /asset-categories list by name", async () => {
    const { fetchAssetCategories } = await import("../asset-categories-service");

    await expect(fetchAssetCategories()).resolves.toEqual({
      items: [{ id: ID }],
      isTruncated: false,
    });
    expect(mockGet).toHaveBeenCalledWith("/asset-categories", {
      query: { page: 1, page_size: 100, ordering: "name" },
    });
  });

  it("creates and edits on the category's own paths", async () => {
    const service = await import("../asset-categories-service");

    await service.createAssetCategory({ name: "Chairs", parent_id: ID });
    await service.updateAssetCategory(ID, { parent_id: null });

    expect(mockPost).toHaveBeenCalledWith("/asset-categories", { name: "Chairs", parent_id: ID });
    expect(mockPatch).toHaveBeenCalledWith(`/asset-categories/${ID}`, { parent_id: null });
  });
});
