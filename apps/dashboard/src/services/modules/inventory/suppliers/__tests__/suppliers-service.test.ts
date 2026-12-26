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

describe("suppliers-service", () => {
  it("lists /suppliers with only the filters given", async () => {
    const { fetchSupplierPage } = await import("../suppliers-service");

    await fetchSupplierPage({ page: 2, pageSize: 10, status: "inactive", tag: "books" });

    expect(mockGet).toHaveBeenCalledWith("/suppliers", {
      query: { page: 2, page_size: 10, status: "inactive", tag: "books" },
    });
  });

  it("reads every supplier by name for a picker", async () => {
    const { fetchAllSuppliers } = await import("../suppliers-service");

    await expect(fetchAllSuppliers()).resolves.toEqual({ items: [{ id: ID }], isTruncated: false });

    expect(mockGet).toHaveBeenCalledWith("/suppliers", {
      query: { page: 1, page_size: 100, ordering: "name" },
    });
  });

  it("creates, edits and changes the status on the supplier's own paths", async () => {
    const service = await import("../suppliers-service");

    await service.createSupplier({ name: "Paper World" });
    await service.updateSupplier(ID, { phone: "" });
    await service.setSupplierStatus(ID, "inactive");

    expect(mockPost).toHaveBeenCalledWith("/suppliers", { name: "Paper World" });
    expect(mockPatch.mock.calls).toEqual([
      [`/suppliers/${ID}`, { phone: "" }],
      [`/suppliers/${ID}`, { status: "inactive" }],
    ]);
  });
});
