import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

const mockGet = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: jest.fn(),
      put: jest.fn(),
      patch: jest.fn(),
      delete: jest.fn(),
      refresh: jest.fn(),
    })),
  };
});

describe("asset-maintenance-service", () => {
  it("lists one asset's repairs", async () => {
    mockGet.mockResolvedValue({ data: [], meta: {} });
    const { fetchMaintenancePage } = await import("../asset-maintenance-service");

    await fetchMaintenancePage({ page: 2, pageSize: 10, assetId: "asset-1" });

    expect(mockGet).toHaveBeenCalledWith("/asset-maintenance", {
      query: { page: 2, page_size: 10, asset_id: "asset-1" },
    });
  });
});
