import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import type { TransportReportKind } from "@/services";
import { maintenanceRecord, routeRecord, transportSettings } from "@/test-fixtures/transport";

import {
  buildCompleteInput,
  buildMaintenanceInput,
  completeMaintenanceDefaults,
  maintenanceToFormValues,
} from "../maintenance/maintenance-helper";
import { tripAt, tripsOf } from "../routes/routes-helper";
import {
  toBillRidersInput,
  toBillRidersResult,
  toTransportReportParams,
  toTransportReportQuery,
} from "../reports/transport-reports-helper";
import { transportSettingsToFormValues } from "../transport-settings/transport-settings-helper";
import { createTransportSettingsSchema } from "../transport-settings/transport-settings.schema";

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
      downloadBlob: mockDownloadBlob,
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
      dueBy: "2027-01-24",
      performedOnGte: "2026-11-01",
      performedOnLte: "2026-11-30",
    });
    mockGet.mockResolvedValueOnce({ data: [], meta: { finance_enabled: true } });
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
          due_by: "2027-01-24",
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

describe("the transport reports service", () => {
  const values = {
    from: "2026-09-01",
    to: "2026-09-30",
    day: "2026-09-15",
    campus: "c1",
    status: "retired",
  };

  it("sends each kind only the options it takes", () => {
    const paramsOf = (kind: TransportReportKind) => {
      const query = toTransportReportQuery(kind, values);
      return query && toTransportReportParams(query);
    };

    expect(paramsOf("fleet-register")).toEqual({ campus: "c1", status: "retired" });
    expect(paramsOf("route-utilization")).toEqual({ campus: "c1", on: "2026-09-15" });
    for (const kind of ["maintenance-cost", "billing-reconciliation"] as const) {
      expect(paramsOf(kind)).toEqual({
        campus: "c1",
        start_date: "2026-09-01",
        end_date: "2026-09-30",
      });
    }
  });

  it("tells rows from a queued job, and exports through its own link", async () => {
    const service = await import("../reports/transport-reports-service");
    const query = { kind: "fleet-register" as const, campusId: "c1" };

    await expect(service.runTransportReport(query)).resolves.toEqual({
      kind: "fleet-register",
      rows: [],
    });
    mockGet.mockResolvedValue({ data: { job_id: "j1" } });
    await expect(service.runTransportReport(query)).resolves.toEqual({ jobId: "j1" });
    mockPost.mockResolvedValue({ data: { job_id: "j2" } });
    await expect(service.exportTransportReport(query, "pdf")).resolves.toEqual({ jobId: "j2" });
    mockPost.mockResolvedValue({ data: { download_url: "https://files.test/x" } });
    await expect(service.fetchTransportReportDownloadUrl("j2")).resolves.toBe(
      "https://files.test/x",
    );

    expect(mockGet).toHaveBeenCalledWith("/transport-reports/fleet-register", {
      query: { campus: "c1" },
    });
    expect(mockPost.mock.calls).toEqual([
      ["/transport-reports/fleet-register:export", { campus: "c1", format: "pdf" }],
      ["/transport-reports/exports/j2:download"],
    ]);
  });

  it("counts and bills a month's riders on one path, the billing under its key", async () => {
    const service = await import("../reports/transport-reports-service");
    const path = "/transport-reports/billing-reconciliation:bill-now";
    const input = { month: "2026-09-01", campus: "c1" };
    mockGet.mockResolvedValue({ data: { riders: 2, no_fee_structure: 1, no_price: 3 } });
    mockPost.mockResolvedValue({ data: { job_id: "j3" } });

    await expect(service.fetchRidersToBill(input)).resolves.toEqual({
      riders: 2,
      no_fee_structure: 1,
      no_price: 3,
    });
    await expect(service.billRiders(input, "key-1")).resolves.toEqual({ jobId: "j3" });

    expect(mockGet).toHaveBeenCalledWith(path, { query: input });
    expect(mockPost).toHaveBeenCalledWith(path, input, { idempotencyKey: "key-1" });
  });

  it("asks for a month only once it is one", () => {
    expect(toBillRidersInput("2026-09")).toEqual({ month: "2026-09-01" });
    expect(toBillRidersInput("2026-09", "c1")).toEqual({ month: "2026-09-01", campus: "c1" });
    expect(toBillRidersInput("")).toBeNull();
    expect(toBillRidersInput("Sept")).toBeNull();
  });

  it("reads the billing job's result, and nothing from one it does not know", () => {
    const refused = {
      student_id: "s1",
      student_name: "Ayesha Khan",
      admission_number: "A-1",
      session_id: "y1",
      session_name: "2026-27",
      reason: "No.",
    };

    expect(
      toBillRidersResult({ billed: 3, nothing_owed: 1, refused: [refused, { student_id: "s2" }] }),
    ).toEqual({ billed: 3, nothingOwed: 1, refused: [refused] });
    expect(toBillRidersResult(null)).toEqual({ billed: 0, nothingOwed: 0, refused: [] });
  });
});

describe("a route's runs", () => {
  it("leaves the date to the server, and sends a delay with its key", async () => {
    const service = await import("../routes/routes-service");
    const delay = { shift: "morning", minutes: 20, reason: "traffic" } as const;

    await service.fetchManifest("r1", "morning");
    await service.downloadManifest("r1", "afternoon");
    await service.reportDelay("r1", delay, "key-1");

    expect(mockGet).toHaveBeenCalledWith("/routes/r1/manifest", { query: { shift: "morning" } });
    expect(mockDownloadBlob).toHaveBeenCalledWith("/routes/r1/manifest", {
      query: { shift: "afternoon", format: "pdf" },
    });
    expect(mockPost).toHaveBeenCalledWith("/routes/r1:report-delay", delay, {
      idempotencyKey: "key-1",
    });
  });

  it("shows the next run first, or the only one the route makes", () => {
    const both = routeRecord({ shift: "both" });

    expect(tripsOf(both)).toEqual(["morning", "afternoon"]);
    expect([tripAt(both, 11), tripAt(both, 12)]).toEqual(["morning", "afternoon"]);
    expect(tripAt(routeRecord({ shift: "morning" }), 15)).toBe("morning");
  });
});

it("refuses a billing start that is not a month, with the form's own message", () => {
  const schema = createTransportSettingsSchema({ monthInvalid: "Enter a month" });
  const values = transportSettingsToFormValues(transportSettings());

  expect(schema.safeParse({ ...values, billing_starts_on: "2026-10" }).success).toBe(true);
  const refused = schema.safeParse({ ...values, billing_starts_on: "Oct 2026" });
  expect(refused.error?.issues).toEqual([
    expect.objectContaining({ path: ["billing_starts_on"], message: "Enter a month" }),
  ]);
});
