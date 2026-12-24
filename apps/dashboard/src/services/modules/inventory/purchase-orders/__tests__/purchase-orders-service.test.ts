import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { ORDER_ID } from "./purchase-orders-fixtures";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockDownloadBlob = jest.fn();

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
      downloadBlob: mockDownloadBlob,
    })),
  };
});

const service = () => import("../purchase-orders-service");

beforeEach(() => {
  mockGet.mockResolvedValue({ data: [], meta: {} });
  mockPost.mockResolvedValue({ data: { id: ORDER_ID }, meta: {} });
  mockPatch.mockResolvedValue({ data: { id: ORDER_ID }, meta: {} });
});

describe("purchase-orders-service", () => {
  it("lists orders by status, supplier and campus", async () => {
    const { fetchPurchaseOrderPage } = await service();

    await fetchPurchaseOrderPage({
      page: 2,
      pageSize: 10,
      search: "paper",
      ordering: "-created_at",
      status: "pending_approval",
      supplierId: "supplier-1",
      campusId: "campus-1",
    });

    expect(mockGet).toHaveBeenCalledWith("/purchase-orders", {
      query: {
        page: 2,
        page_size: 10,
        search: "paper",
        ordering: "-created_at",
        status: "pending_approval",
        supplier_id: "supplier-1",
        campus_id: "campus-1",
      },
    });
  });

  it("creates an order and changes a draft", async () => {
    const { createPurchaseOrder, updatePurchaseOrder } = await service();
    const input = { supplier_id: "supplier-1", campus_id: "campus-1" };

    await createPurchaseOrder(input);
    await updatePurchaseOrder(ORDER_ID, { notes: "Urgent" });

    expect(mockPost).toHaveBeenCalledWith("/purchase-orders", input);
    expect(mockPatch).toHaveBeenCalledWith(`/purchase-orders/${ORDER_ID}`, { notes: "Urgent" });
  });

  it("posts each step to its own action with its own field", async () => {
    const orders = await service();

    await orders.submitPurchaseOrder(ORDER_ID);
    await orders.approvePurchaseOrder(ORDER_ID);
    await orders.rejectPurchaseOrder(ORDER_ID, " Too dear ");
    await orders.placePurchaseOrder(ORDER_ID);
    await orders.cancelPurchaseOrder(ORDER_ID, "Not needed");
    await orders.closePurchaseOrder(ORDER_ID, "Out of stock");

    expect(mockPost.mock.calls).toEqual([
      [`/purchase-orders/${ORDER_ID}:submit`, {}],
      [`/purchase-orders/${ORDER_ID}:approve`, {}],
      [`/purchase-orders/${ORDER_ID}:reject`, { decision_note: "Too dear" }],
      [`/purchase-orders/${ORDER_ID}:order`, {}],
      [`/purchase-orders/${ORDER_ID}:cancel`, { cancel_reason: "Not needed" }],
      [`/purchase-orders/${ORDER_ID}:close`, { closed_short_reason: "Out of stock" }],
    ]);
  });

  it("sends a receipt under its idempotency key", async () => {
    const { receivePurchaseOrder } = await service();
    const input = {
      received_on: "2026-12-20",
      delivery_note_no: "DN-77",
      lines: [{ id: "line-1", quantity: "8.00" }],
    };

    await receivePurchaseOrder(ORDER_ID, input, "key-1");

    expect(mockPost).toHaveBeenCalledWith(`/purchase-orders/${ORDER_ID}:receive`, input, {
      idempotencyKey: "key-1",
    });
  });

  it("reads the order, its receipts, its match and its PDF", async () => {
    const pdf = new Blob(["%PDF"]);
    mockDownloadBlob.mockResolvedValue(pdf);
    const orders = await service();

    await orders.fetchPurchaseOrder(ORDER_ID);
    await orders.fetchReceiptPage(ORDER_ID, { page: 2, pageSize: 10 });
    await orders.fetchPurchaseOrderMatch(ORDER_ID);

    expect(mockGet).toHaveBeenCalledWith(`/purchase-orders/${ORDER_ID}`);
    expect(mockGet).toHaveBeenCalledWith(`/purchase-orders/${ORDER_ID}/receipts`, {
      query: { page: 2, page_size: 10 },
    });
    expect(mockGet).toHaveBeenCalledWith(`/purchase-orders/${ORDER_ID}/match`);
    await expect(orders.downloadPurchaseOrder(ORDER_ID)).resolves.toBe(pdf);
    expect(mockDownloadBlob).toHaveBeenCalledWith(`/purchase-orders/${ORDER_ID}/pdf`);
  });

  it("looks up only the active stock items of the order's campus", async () => {
    const { fetchOrderableStockItems } = await service();

    await expect(fetchOrderableStockItems("campus-1")).resolves.toEqual({
      items: [],
      isTruncated: false,
    });

    expect(mockGet).toHaveBeenCalledWith("/stock-items", {
      query: {
        page: 1,
        page_size: 100,
        ordering: "name",
        campus_id: "campus-1",
        status: "active",
      },
    });
  });
});
