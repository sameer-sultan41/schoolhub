import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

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

const PAGE_META = { pagination: { page: 1, page_size: 100, total_count: 1, total_pages: 1 } };
const ID = "4b0c8f8e-1f2a-4c3d-9e8f-0a1b2c3d4e5f";

beforeEach(() => {
  jest.resetModules();
  for (const mock of [mockGet, mockPost]) mock.mockReset();
  mockGet.mockResolvedValue({ data: [{ id: ID }], meta: PAGE_META });
  mockPost.mockResolvedValue({ data: { id: ID } });
});

describe("asset-assignments-service", () => {
  it("lists one asset's custody records", async () => {
    const { fetchAssignmentPage } = await import("../asset-assignments-service");

    await fetchAssignmentPage({ page: 1, pageSize: 1, assetId: ID, status: "active" });

    expect(mockGet).toHaveBeenCalledWith("/asset-assignments", {
      query: { page: 1, page_size: 1, asset_id: ID, status: "active" },
    });
  });

  it("returns the asset through its assignment", async () => {
    const { returnAsset } = await import("../asset-assignments-service");

    await returnAsset(ID, { returned_on: "2026-12-02", condition: "poor" });

    expect(mockPost).toHaveBeenCalledWith(`/asset-assignments/${ID}:return`, {
      returned_on: "2026-12-02",
      condition: "poor",
    });
  });
});
