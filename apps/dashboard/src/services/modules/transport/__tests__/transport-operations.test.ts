import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import { maintenanceRecord } from "@/test-fixtures/transport";

import {
  buildCompleteInput,
  buildMaintenanceInput,
  completeMaintenanceDefaults,
  maintenanceToFormValues,
} from "../maintenance/maintenance-helper";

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

const page = { pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 1 } };

beforeEach(() => {
  jest.clearAllMocks();
  mockGet.mockResolvedValue({ data: [], meta: page });
  mockPost.mockResolvedValue({ data: {} });
  mockPatch.mockResolvedValue({ data: {} });
});

describe("the maintenance service", () => {
  it("calls the maintenance paths, with each filter under the API's own name", async () => {
    const service = await import("../maintenance/maintenance-service");
    const input = buildMaintenanceInput(maintenanceToFormValues());

    await service.fetchMaintenancePage({
      status: "scheduled",
      maintenanceType: "repair",
      vehicleId: "v1",
      campusId: "c1",
      nextDueOnLte: "2027-01-24",
      performedOnGte: "2026-11-01",
      performedOnLte: "2026-11-30",
    });
    await service.fetchMaintenanceExpenseCategories();
    await service.createMaintenance({ ...input, vehicle_id: "v1" });
    await service.updateMaintenance("m1", input);
    await service.startMaintenance("m1", "2026-12-25");
    await service.completeMaintenance("m1", { cost: "10" }, "key-1");
    await service.cancelMaintenance("m1");
    await service.correctOdometer("m1", 99000);

    expect(mockGet).toHaveBeenCalledWith(
      "/vehicle-maintenance",
      expect.objectContaining({
        query: expect.objectContaining({
          status: "scheduled",
          maintenance_type: "repair",
          vehicle_id: "v1",
          campus_id: "c1",
          next_due_on__lte: "2027-01-24",
          performed_on__gte: "2026-11-01",
          performed_on__lte: "2026-11-30",
        }) as unknown,
      }),
    );
    expect(mockGet).toHaveBeenCalledWith("/vehicle-maintenance/expense-categories");
    expect(mockPatch).toHaveBeenCalledWith("/vehicle-maintenance/m1", input);
    expect(mockPost.mock.calls).toEqual([
      ["/vehicle-maintenance", { ...input, vehicle_id: "v1" }],
      ["/vehicle-maintenance/m1:start", { down_from: "2026-12-25" }],
      ["/vehicle-maintenance/m1:complete", { cost: "10" }, { idempotencyKey: "key-1" }],
      ["/vehicle-maintenance/m1:cancel"],
      ["/vehicle-maintenance/m1:correct-odometer", { odometer_km: 99000 }],
    ]);
  });

  it("reads only active suppliers", async () => {
    const { fetchActiveSuppliers } = await import("../../suppliers/suppliers-service");

    await fetchActiveSuppliers();

    expect(mockGet).toHaveBeenCalledWith(
      "/suppliers",
      expect.objectContaining({ query: expect.objectContaining({ status: "active" }) as unknown }),
    );
  });

  it("sends the workshop only when it changed, null for a cleared one", () => {
    const record = maintenanceRecord({ supplier_id: "s1" });
    const values = maintenanceToFormValues(record);

    expect(buildMaintenanceInput(values, record)).not.toHaveProperty("supplier_id");
    expect(buildMaintenanceInput({ ...values, supplier_id: "" }, record).supplier_id).toBeNull();
  });

  it("leaves out finance's fields when they were not asked", () => {
    const values = {
      ...completeMaintenanceDefaults(maintenanceRecord({ down_from: "2026-12-20" }), "2026-12-25"),
      tax_amount: "5",
      payment_method: "cash" as const,
    };

    expect(buildCompleteInput(values, { asksFinance: false })).toEqual({
      performed_on: "2026-12-25",
      down_from: "2026-12-20",
    });
    expect(buildCompleteInput(values, { asksFinance: true })).toMatchObject({
      tax_amount: "5",
      payment_method: "cash",
    });
  });
});
