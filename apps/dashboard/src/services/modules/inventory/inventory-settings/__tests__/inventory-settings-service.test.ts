import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

const mockGet = jest.fn();
const mockPatch = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: jest.fn(),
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
  for (const mock of [mockGet, mockPatch]) mock.mockReset();
  mockGet.mockResolvedValue({ data: [{ id: ID }], meta: PAGE_META });
  mockPatch.mockResolvedValue({ data: { id: ID } });
});

describe("inventory-settings-service", () => {
  it("reads and changes /inventory/settings", async () => {
    const service = await import("../inventory-settings-service");

    await service.fetchSettings();
    await service.updateSettings({ po_auto_approve_limit: "500.00" });

    expect(mockGet).toHaveBeenCalledWith("/inventory/settings");
    expect(mockPatch).toHaveBeenCalledWith("/inventory/settings", {
      po_auto_approve_limit: "500.00",
    });
  });

  it("reads the whole /inventory/approver-roles list by name", async () => {
    const { fetchApproverRoles } = await import("../inventory-settings-service");

    await expect(fetchApproverRoles()).resolves.toEqual({
      items: [{ id: ID }],
      isTruncated: false,
    });
    expect(mockGet).toHaveBeenCalledWith("/inventory/approver-roles", {
      query: { page: 1, page_size: 100, ordering: "name" },
    });
  });
});
