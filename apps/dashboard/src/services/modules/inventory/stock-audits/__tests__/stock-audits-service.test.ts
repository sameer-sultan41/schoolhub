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
const OTHER_ID = "5b0c8f8e-1f2a-4c3d-9e8f-0a1b2c3d4e5f";

beforeEach(() => {
  jest.resetModules();
  for (const mock of [mockGet, mockPost, mockPatch]) {
    mock.mockReset();
    mock.mockResolvedValue({ data: { id: ID } });
  }
  mockGet.mockResolvedValue({ data: [{ id: ID }], meta: PAGE_META });
});

describe("stock-audits-service", () => {
  it("lists a campus's counts", async () => {
    const { fetchAuditPage } = await import("../stock-audits-service");

    await fetchAuditPage({ status: "counting", campusId: OTHER_ID });

    expect(mockGet).toHaveBeenCalledWith("/inventory-stock-audits", {
      query: { status: "counting", campus_id: OTHER_ID, page_size: 25 },
    });
  });

  it("reads one count", async () => {
    const { fetchAudit } = await import("../stock-audits-service");
    mockGet.mockResolvedValue({ data: { id: ID } });

    await expect(fetchAudit(ID)).resolves.toEqual({ id: ID });
    expect(mockGet).toHaveBeenCalledWith(`/inventory-stock-audits/${ID}`);
  });

  it("reads every page of the sheet in the API's own order", async () => {
    const { fetchAuditItems } = await import("../stock-audits-service");
    const pagination = { page: 1, page_size: 100, total_count: 101, total_pages: 2 };
    mockGet.mockResolvedValueOnce({ data: [{ stock_item_id: ID }], meta: { pagination } });
    mockGet.mockResolvedValueOnce({
      data: [{ stock_item_id: OTHER_ID }],
      meta: { pagination: { ...pagination, page: 2 } },
    });

    const sheet = await fetchAuditItems(ID);

    expect(sheet).toEqual({
      items: [{ stock_item_id: ID }, { stock_item_id: OTHER_ID }],
      isTruncated: false,
    });
    expect(mockGet).toHaveBeenLastCalledWith(`/inventory-stock-audits/${ID}/items`, {
      query: { page: 2, page_size: 100 },
    });
  });

  it("saves counts under the count's items", async () => {
    const { saveCounts } = await import("../stock-audits-service");
    const lines = [{ stock_item_id: OTHER_ID, counted_quantity: null }];

    await saveCounts(ID, lines);

    expect(mockPatch).toHaveBeenCalledWith(`/inventory-stock-audits/${ID}/items`, { items: lines });
  });

  it("starts, closes and cancels", async () => {
    const { cancelAudit, closeAudit, startAudit } = await import("../stock-audits-service");
    const input = { campus_id: OTHER_ID, asset_category_id: null };

    await startAudit(input);
    await closeAudit(ID);
    await cancelAudit(ID);

    expect(mockPost.mock.calls).toEqual([
      ["/inventory-stock-audits", input],
      [`/inventory-stock-audits/${ID}:close`],
      [`/inventory-stock-audits/${ID}:cancel`],
    ]);
  });
});
