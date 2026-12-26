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

const PAGE_META = { pagination: { page: 1, page_size: 10, total_count: 1, total_pages: 1 } };

beforeEach(() => {
  jest.resetModules();
  mockGet.mockReset().mockResolvedValue({ data: [{ id: "movement" }], meta: PAGE_META });
  mockPost.mockReset().mockResolvedValue({ data: { id: "movement" } });
});

describe("stock-movements-service", () => {
  it("lists one item's movements", async () => {
    const { fetchStockMovementPage } = await import("../stock-movements-service");

    await fetchStockMovementPage({ page: 1, pageSize: 10, stockItemId: "item" });

    expect(mockGet).toHaveBeenCalledWith("/stock-movements", {
      query: { page: 1, page_size: 10, stock_item_id: "item" },
    });
  });

  it("sends each write to its own path with its idempotency key", async () => {
    const service = await import("../stock-movements-service");
    const issue = { stock_item_id: "item", movement_type: "issue_out" as const, quantity: "5" };
    const transfer = { from_item_id: "item", to_item_id: "target", quantity: "2" };

    await service.recordStockMovement(issue, "key-1");
    await service.transferStock(transfer, "key-2");

    expect(mockPost.mock.calls).toEqual([
      ["/stock-movements", issue, { idempotencyKey: "key-1" }],
      ["/stock-movements:transfer", transfer, { idempotencyKey: "key-2" }],
    ]);
  });
});
