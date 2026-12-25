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

describe("my-assets-service", () => {
  it("lists the caller's own assets", async () => {
    mockGet.mockResolvedValue({ data: [], meta: {} });
    const { fetchMyAssetPage } = await import("../my-assets-service");

    await fetchMyAssetPage({ page: 1, pageSize: 10 });

    expect(mockGet).toHaveBeenCalledWith("/my-assets", { query: { page: 1, page_size: 10 } });
  });

  it("reports a fault on one of them", async () => {
    const asset = { asset_id: "asset-1" };
    mockPost.mockResolvedValue({ data: asset });
    const { reportFault } = await import("../my-assets-service");

    await expect(reportFault("asset-1", "No power")).resolves.toBe(asset);

    expect(mockPost).toHaveBeenCalledWith("/my-assets/asset-1:report-fault", {
      description: "No power",
    });
  });
});
