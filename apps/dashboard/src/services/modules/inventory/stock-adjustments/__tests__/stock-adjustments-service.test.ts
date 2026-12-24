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
const OTHER_ID = "5b0c8f8e-1f2a-4c3d-9e8f-0a1b2c3d4e5f";

beforeEach(() => {
  jest.resetModules();
  for (const mock of [mockGet, mockPost]) {
    mock.mockReset();
    mock.mockResolvedValue({ data: { id: ID } });
  }
  mockGet.mockResolvedValue({ data: [{ id: ID }], meta: PAGE_META });
});

describe("stock-adjustments-service", () => {
  it("lists one item's pending adjustments", async () => {
    const { fetchAdjustmentPage } = await import("../stock-adjustments-service");

    await fetchAdjustmentPage({ stockItemId: OTHER_ID, status: "pending", kind: "write_off" });

    expect(mockGet).toHaveBeenCalledWith("/stock-adjustments", {
      query: { stock_item_id: OTHER_ID, status: "pending", kind: "write_off" },
    });
  });

  it("searches the stock items an adjustment can name", async () => {
    const { searchAdjustableItems } = await import("../stock-adjustments-service");

    await expect(searchAdjustableItems("chalk")).resolves.toEqual([{ id: ID }]);

    expect(mockGet).toHaveBeenCalledWith("/stock-items", {
      query: { page: 1, page_size: 20, search: "chalk", ordering: "name" },
    });
  });

  it("requests, approves and rejects", async () => {
    const { approveAdjustment, createAdjustment, rejectAdjustment } =
      await import("../stock-adjustments-service");
    const input = {
      stock_item_id: OTHER_ID,
      kind: "write_off",
      quantity_delta: "-2.00",
      reason: "Broken",
    } as const;

    await createAdjustment(input);
    await approveAdjustment(ID);
    await rejectAdjustment(ID, "Count again");

    expect(mockPost.mock.calls).toEqual([
      ["/stock-adjustments", input],
      [`/stock-adjustments/${ID}:approve`],
      [`/stock-adjustments/${ID}:reject`, { decision_note: "Count again" }],
    ]);
  });
});
