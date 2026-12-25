import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { INVOICE_ID } from "./purchase-invoices-fixtures";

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

const service = () => import("../purchase-invoices-service");

beforeEach(() => {
  mockPost.mockResolvedValue({ data: { id: INVOICE_ID }, meta: {} });
  mockPatch.mockResolvedValue({ data: { id: INVOICE_ID }, meta: {} });
});

describe("purchase-invoices-service", () => {
  it("lists one order's invoices", async () => {
    mockGet.mockResolvedValue({ data: [], meta: {} });
    const { fetchInvoicePage } = await service();

    await fetchInvoicePage({ page: 1, pageSize: 10, purchaseOrderId: "order-1" });

    expect(mockGet).toHaveBeenCalledWith("/purchase-invoices", {
      query: { page: 1, page_size: 10, purchase_order_id: "order-1" },
    });
  });

  it("finds an order's invoice by its whole number, in any case", async () => {
    const wanted = { id: INVOICE_ID, invoice_no: "inv-9" };
    mockGet.mockResolvedValue({ data: [{ id: "other", invoice_no: "INV-90" }, wanted], meta: {} });
    const { findRecordedInvoice } = await service();

    await expect(findRecordedInvoice("order-1", "INV-9")).resolves.toEqual(wanted);
    await expect(findRecordedInvoice("order-1", "INV")).resolves.toBeUndefined();
    expect(mockGet).toHaveBeenNthCalledWith(1, "/purchase-invoices", {
      query: expect.objectContaining({ purchase_order_id: "order-1", search: "INV-9" }) as unknown,
    });
  });

  it("records, corrects and sends an invoice to finance", async () => {
    const { createInvoice, sendInvoiceToFinance, updateInvoice } = await service();
    const input = {
      purchase_order_id: "order-1",
      invoice_no: "INV-9",
      invoice_date: "2026-12-21",
      amount: "2000.00",
    };

    await createInvoice(input);
    await updateInvoice(INVOICE_ID, { amount: "1900.00" });
    await sendInvoiceToFinance(INVOICE_ID);

    expect(mockPost).toHaveBeenNthCalledWith(1, "/purchase-invoices", input);
    expect(mockPatch).toHaveBeenCalledWith(`/purchase-invoices/${INVOICE_ID}`, {
      amount: "1900.00",
    });
    expect(mockPost).toHaveBeenNthCalledWith(
      2,
      `/purchase-invoices/${INVOICE_ID}:post-expense`,
      {},
    );
  });

  it("reads the bill's link from the invoice's own route", async () => {
    mockGet.mockResolvedValue({ data: { download_url: "https://files.test/bill" }, meta: {} });
    const { fetchInvoiceFileUrl } = await service();

    await expect(fetchInvoiceFileUrl(INVOICE_ID)).resolves.toBe("https://files.test/bill");
    expect(mockGet).toHaveBeenCalledWith(`/purchase-invoices/${INVOICE_ID}/file`);
  });
});
