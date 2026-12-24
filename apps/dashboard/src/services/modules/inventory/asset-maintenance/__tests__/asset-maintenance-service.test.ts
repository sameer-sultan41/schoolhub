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

const RECORD = { id: "record-1" };

beforeEach(() => {
  jest.resetModules();
  for (const mock of [mockGet, mockPost, mockPatch]) {
    mock.mockReset();
    mock.mockResolvedValue({ data: RECORD, meta: {} });
  }
});

describe("asset-maintenance-service", () => {
  it("lists with the API's own filter names", async () => {
    mockGet.mockResolvedValue({ data: [], meta: {} });
    const { fetchMaintenancePage } = await import("../asset-maintenance-service");

    await fetchMaintenancePage({
      page: 2,
      pageSize: 10,
      search: "dell",
      ordering: "-created_at",
      assetId: "asset-1",
      campusId: "campus-1",
      supplierId: "supplier-1",
      nextDueBefore: "2027-01-01",
      status: "scheduled",
      maintenanceType: "service",
    });

    expect(mockGet).toHaveBeenCalledWith("/asset-maintenance", {
      query: {
        page: 2,
        page_size: 10,
        search: "dell",
        ordering: "-created_at",
        asset_id: "asset-1",
        campus_id: "campus-1",
        supplier_id: "supplier-1",
        next_due_before: "2027-01-01",
        status: "scheduled",
        maintenance_type: "service",
      },
    });
  });

  it("reads, schedules and edits a record", async () => {
    const service = await import("../asset-maintenance-service");
    const input = { asset_id: "asset-1", maintenance_type: "service" as const };

    await expect(service.fetchMaintenance("record-1")).resolves.toBe(RECORD);
    await expect(service.createMaintenance(input)).resolves.toBe(RECORD);
    await expect(service.updateMaintenance("record-1", { cost: "10.00" })).resolves.toBe(RECORD);

    expect(mockGet).toHaveBeenCalledWith("/asset-maintenance/record-1");
    expect(mockPost).toHaveBeenCalledWith("/asset-maintenance", input);
    expect(mockPatch).toHaveBeenCalledWith("/asset-maintenance/record-1", { cost: "10.00" });
  });

  it("posts each action to its own path", async () => {
    const service = await import("../asset-maintenance-service");

    await expect(service.startMaintenance("record-1")).resolves.toBe(RECORD);
    await expect(
      service.completeMaintenance("record-1", { performed_on: "2026-12-20" }),
    ).resolves.toBe(RECORD);
    await expect(service.cancelMaintenance("record-1")).resolves.toBe(RECORD);
    await expect(service.postMaintenanceExpense("record-1")).resolves.toBe(RECORD);

    expect(mockPost.mock.calls).toEqual([
      ["/asset-maintenance/record-1:start"],
      ["/asset-maintenance/record-1:complete", { performed_on: "2026-12-20" }],
      ["/asset-maintenance/record-1:cancel"],
      ["/asset-maintenance/record-1:post-expense"],
    ]);
  });
});
