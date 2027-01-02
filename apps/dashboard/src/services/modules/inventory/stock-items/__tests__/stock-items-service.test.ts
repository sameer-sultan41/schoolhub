import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { stockItemRecord, targetItemRecord } from "./stock-items-fixtures";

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

const ID = "4b0c8f8e-1f2a-4c3d-9e8f-0a1b2c3d4e5f";

function pageMeta(totalPages = 1) {
  return {
    pagination: { page: 1, page_size: 100, total_count: 1, total_pages: totalPages },
  };
}

beforeEach(() => {
  jest.resetModules();
  for (const mock of [mockGet, mockPost, mockPatch]) mock.mockReset();
  mockGet.mockResolvedValue({ data: [{ id: ID }], meta: pageMeta() });
  mockPost.mockResolvedValue({ data: { id: ID } });
  mockPatch.mockResolvedValue({ data: { id: ID } });
});

describe("stock-items-service", () => {
  it("lists /stock-items with the API's own filter names", async () => {
    const { fetchStockItemPage } = await import("../stock-items-service");

    await fetchStockItemPage({
      page: 1,
      pageSize: 10,
      ordering: "name",
      status: "active",
      categoryId: "category",
      campusId: "campus",
      belowReorder: true,
    });

    expect(mockGet).toHaveBeenCalledWith("/stock-items", {
      query: {
        page: 1,
        page_size: 10,
        ordering: "name",
        status: "active",
        asset_category_id: "category",
        campus_id: "campus",
        below_reorder: true,
      },
    });
  });

  it("reads one item and its purchases, and writes through /stock-items", async () => {
    const service = await import("../stock-items-service");

    await service.fetchStockItem(ID);
    await service.fetchStockPurchasePage(ID, { page: 2, pageSize: 10 });
    await service.updateStockItem(ID, { name: "Paper" });
    await service.setStockItemStatus(ID, "inactive");
    await service.createStockItem({ name: "Paper", unit: "ream", campus_id: "campus" });

    expect(mockGet.mock.calls).toEqual([
      [`/stock-items/${ID}`],
      [`/stock-items/${ID}/purchase-history`, { query: { page: 2, page_size: 10 } }],
    ]);
    expect(mockPatch.mock.calls).toEqual([
      [`/stock-items/${ID}`, { name: "Paper" }],
      [`/stock-items/${ID}`, { status: "inactive" }],
    ]);
    expect(mockPost).toHaveBeenCalledWith("/stock-items", {
      name: "Paper",
      unit: "ream",
      campus_id: "campus",
    });
  });

  it("corrects an opening cost, and starts the import as a job", async () => {
    const service = await import("../stock-items-service");
    const file = new File(["name"], "stock.csv", { type: "text/csv" });

    await service.correctOpeningCost(ID, "4.00");
    mockPost.mockResolvedValue({ data: { job_id: "job-1", status: "queued" } });
    await expect(service.triggerStockItemImport(file)).resolves.toEqual({ jobId: "job-1" });

    expect(mockPost.mock.calls[0]).toEqual([
      `/stock-items/${ID}:correct-opening-cost`,
      { unit_cost: "4.00" },
    ]);
    const [path, body] = mockPost.mock.calls[1] as [string, FormData];
    expect(path).toBe("/stock-items:import");
    expect(body.get("file")).toBeInstanceOf(File);
  });

  it("keeps only the exact SKU and unit of the search as transfer targets", async () => {
    const { fetchTransferTargets } = await import("../stock-items-service");
    const target = targetItemRecord();
    mockGet.mockResolvedValue({
      data: [stockItemRecord(), target, targetItemRecord({ sku: "PAP-A4-80" })],
      meta: pageMeta(),
    });

    await expect(fetchTransferTargets(stockItemRecord())).resolves.toEqual({
      items: [target],
      isTruncated: false,
    });
    expect(mockGet).toHaveBeenCalledWith("/stock-items", {
      query: { page: 1, page_size: 100, search: "PAP-A4", status: "active", ordering: "-sku" },
    });
  });

  it("searches the active items of one campus for an order's lines", async () => {
    const { fetchOrderableStockItems } = await import("../stock-items-service");

    const { items } = await fetchOrderableStockItems("campus-1", "chalk");

    expect(items).toEqual([{ id: ID }]);
    expect(mockGet).toHaveBeenCalledWith("/stock-items", {
      query: {
        page: 1,
        page_size: 20,
        search: "chalk",
        ordering: "name",
        campus_id: "campus-1",
        status: "active",
      },
    });
  });

  it("says when the transfer search was cut short", async () => {
    const { fetchTransferTargets } = await import("../stock-items-service");
    mockGet.mockResolvedValue({ data: [], meta: pageMeta(2) });

    await expect(fetchTransferTargets(stockItemRecord())).resolves.toEqual({
      items: [],
      isTruncated: true,
    });
  });
});
