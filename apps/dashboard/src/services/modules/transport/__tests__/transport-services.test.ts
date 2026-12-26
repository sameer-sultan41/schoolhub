import type * as ApiClientModule from "@schoolhub/api-client";
import type { ApiClientConfig } from "@schoolhub/api-client";

import {
  ATTENDANT_ID,
  DRIVER_ID,
  driverRecord,
  FEE_HEAD_ID,
  routeRecord,
  routeStop,
  STAFF_ID,
  transportSettings,
  vehicleRecord,
} from "@/test-fixtures/transport";

import {
  buildDriverInput,
  buildDriverUpdate,
  driverToFormValues,
  toDriverFilters,
} from "../drivers/drivers-helper";
import { createDriverFormSchema } from "../drivers/drivers.schema";
import {
  buildRouteStopInput,
  buildRouteStopUpdate,
  routeStopToFormValues,
} from "../route-stops/route-stops-helper";
import { createRouteStopFormSchema } from "../route-stops/route-stops.schema";
import {
  buildAllocateInput,
  buildRouteInput,
  buildRouteUpdate,
  routeToAllocateValues,
  routeToFormValues,
} from "../routes/routes-helper";
import {
  buildTransportSettingsUpdate,
  transportSettingsToFormValues,
} from "../transport-settings/transport-settings-helper";
import {
  buildVehicleInput,
  buildVehicleUpdate,
  vehicleToFormValues,
} from "../vehicles/vehicles-helper";
import { createVehicleFormSchema } from "../vehicles/vehicles.schema";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const mockDelete = jest.fn();

jest.mock("@schoolhub/api-client", () => {
  const actual = jest.requireActual<typeof ApiClientModule>("@schoolhub/api-client");
  return {
    ...actual,
    createApiClient: jest.fn((_config: ApiClientConfig) => ({
      get: mockGet,
      post: mockPost,
      put: jest.fn(),
      patch: mockPatch,
      delete: mockDelete,
      refresh: jest.fn(),
    })),
  };
});

const page = { pagination: { page: 1, page_size: 25, total_count: 0, total_pages: 1 } };

describe("the transport services", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockResolvedValue({ data: [], meta: page });
    mockPost.mockResolvedValue({ data: {} });
    mockPatch.mockResolvedValue({ data: {} });
    mockDelete.mockResolvedValue({ data: null });
  });

  it("calls the vehicle paths, with each filter under the API's own name", async () => {
    const service = await import("../vehicles/vehicles-service");
    const input = buildVehicleInput({ ...vehicleToFormValues(), registration_no: "A-1" });

    await service.fetchVehiclePage({
      search: "leb",
      status: "active",
      vehicleType: "van",
      campusId: "c1",
      insuranceExpiryLte: "2027-01-24",
      fitnessExpiryLte: "2027-01-25",
    });
    await service.createVehicle(input);
    await service.updateVehicle("v1", input);
    await service.retireVehicle("v1");

    expect(mockGet).toHaveBeenCalledWith(
      "/vehicles",
      expect.objectContaining({
        query: expect.objectContaining({
          search: "leb",
          status: "active",
          vehicle_type: "van",
          campus_id: "c1",
          insurance_expiry__lte: "2027-01-24",
          fitness_expiry__lte: "2027-01-25",
        }) as unknown,
      }),
    );
    expect(mockPost).toHaveBeenCalledWith("/vehicles", input);
    expect(mockPatch).toHaveBeenCalledWith("/vehicles/v1", input);
    expect(mockPost).toHaveBeenCalledWith("/vehicles/v1:retire");
  });

  it("reads each document's signed link from its own path", async () => {
    const { fetchVehicleDocumentUrl } = await import("../vehicles/vehicles-service");
    mockGet.mockResolvedValue({ data: { download_url: "https://files.test/x" } });

    await expect(fetchVehicleDocumentUrl("v1", "registration")).resolves.toBe(
      "https://files.test/x",
    );
    await fetchVehicleDocumentUrl("v1", "insurance");

    expect(mockGet.mock.calls.map(([path]: unknown[]) => path)).toEqual([
      "/vehicles/v1/registration-file:download",
      "/vehicles/v1/insurance-file:download",
    ]);
  });

  it("calls the driver paths, with each filter under the API's own name", async () => {
    const service = await import("../drivers/drivers-service");
    const input = buildDriverInput(driverToFormValues());

    await service.fetchDriverPage({ transportRole: "attendant", licenseExpiryLte: "2027-01-24" });
    await service.createDriver({ staff_id: STAFF_ID, ...input });
    await service.updateDriver("d1", input);

    expect(mockGet).toHaveBeenCalledWith(
      "/drivers",
      expect.objectContaining({
        query: expect.objectContaining({
          transport_role: "attendant",
          license_expiry__lte: "2027-01-24",
        }) as unknown,
      }),
    );
    expect(mockPost).toHaveBeenCalledWith("/drivers", { staff_id: STAFF_ID, ...input });
    expect(mockPatch).toHaveBeenCalledWith("/drivers/d1", input);
  });

  it("calls the route paths, and allocates through the colon action", async () => {
    const service = await import("../routes/routes-service");
    const input = buildRouteInput({ ...routeToFormValues(), name: "Gulberg" });

    await service.fetchRoutePage({ shift: "morning", campusId: "c1" });
    await service.fetchRoute("r1");
    await service.createRoute(input);
    await service.updateRoute("r1", input);
    await service.deleteRoute("r1");
    await service.allocateRoute("r1", { driver_id: null });

    expect(mockGet).toHaveBeenCalledWith(
      "/routes",
      expect.objectContaining({
        query: expect.objectContaining({ shift: "morning", campus_id: "c1" }) as unknown,
      }),
    );
    expect(mockGet).toHaveBeenCalledWith("/routes/r1");
    expect(mockPost).toHaveBeenCalledWith("/routes", input);
    expect(mockPatch).toHaveBeenCalledWith("/routes/r1", input);
    expect(mockDelete).toHaveBeenCalledWith("/routes/r1");
    expect(mockPost).toHaveBeenCalledWith("/routes/r1:allocate", { driver_id: null });
  });

  it("calls the stop paths under their route, and reorders with every id", async () => {
    const service = await import("../route-stops/route-stops-service");
    const input = buildRouteStopInput({ ...routeStopToFormValues(), name: "Main Market" });

    await service.fetchRouteStops("r1");
    await service.createRouteStop("r1", input);
    await service.updateRouteStop("r1", "s1", input);
    await service.deleteRouteStop("r1", "s1");
    await service.reorderRouteStops("r1", ["s2", "s1"]);

    expect(mockGet).toHaveBeenCalledWith("/routes/r1/route-stops");
    expect(mockPost).toHaveBeenCalledWith("/routes/r1/route-stops", input);
    expect(mockPatch).toHaveBeenCalledWith("/routes/r1/route-stops/s1", input);
    expect(mockDelete).toHaveBeenCalledWith("/routes/r1/route-stops/s1");
    expect(mockPost).toHaveBeenCalledWith("/routes/r1:reorder-stops", { stop_ids: ["s2", "s1"] });
  });

  it("calls the settings paths", async () => {
    const service = await import("../transport-settings/transport-settings-service");

    await service.fetchTransportSettings();
    await service.fetchTransportFeeHeads();
    mockGet.mockResolvedValueOnce({ data: [], meta: { finance_enabled: false } });
    await expect(service.fetchSettingsExpenseCategories()).resolves.toEqual({
      financeEnabled: false,
      categories: [],
    });
    await expect(service.fetchSettingsExpenseCategories()).rejects.toThrow("finance_enabled");
    await service.updateTransportSettings({ part_month: "full_month" });

    expect(mockGet).toHaveBeenCalledWith("/transport-settings");
    expect(mockGet).toHaveBeenCalledWith("/transport-settings/fee-heads");
    expect(mockGet).toHaveBeenCalledWith("/transport-settings/expense-categories");
    expect(mockPatch).toHaveBeenCalledWith("/transport-settings", { part_month: "full_month" });
  });
});

describe("the transport request bodies", () => {
  it("clears a text field as an empty string and a date or campus as null", () => {
    const vehicle = vehicleRecord({ insurance_expiry: "2027-01-01" });
    expect(
      buildVehicleInput({
        ...vehicleToFormValues(vehicle),
        make_model: "",
        campus_id: "",
        insurance_expiry: "",
      }),
    ).toMatchObject({ make_model: "", campus_id: null, insurance_expiry: null });

    const driver = driverRecord({ transport_role: "attendant" });
    expect(
      buildDriverInput({ ...driverToFormValues(driver), license_no: "", license_expiry: "" }),
    ).toMatchObject({ license_no: "", license_expiry: null });

    expect(
      buildRouteInput({ ...routeToFormValues(routeRecord()), code: "", default_fee_amount: "" }),
    ).toMatchObject({ code: "", default_fee_amount: null });
  });

  it("reads only active records as due, unless a status was picked", () => {
    const due = { status: "", role: "", campus: "", due: "licence" };

    expect(toDriverFilters(due, "2026-12-25")).toMatchObject({
      status: "active",
      licenseExpiryLte: "2027-01-24",
    });
    expect(toDriverFilters({ ...due, status: "inactive" }, "2026-12-25").status).toBe("inactive");
    expect(toDriverFilters({ ...due, due: "" }, "2026-12-25").status).toBeUndefined();
  });

  it("edits with only the fields that differ from what the form was filled from", () => {
    const vehicle = vehicleToFormValues(
      vehicleRecord({ registration_file_id: "f1", insurance_file_id: "f2" }),
    );
    expect(buildVehicleUpdate(vehicle, vehicle)).toEqual({});
    expect(
      buildVehicleUpdate({ ...vehicle, capacity: "12", registration_file_id: "" }, vehicle),
    ).toEqual({ capacity: 12, registration_file_id: null });

    const driver = driverToFormValues(driverRecord());
    expect(buildDriverUpdate(driver, driver)).toEqual({});
    expect(buildDriverUpdate({ ...driver, license_expiry: "" }, driver)).toEqual({
      license_expiry: null,
    });

    const route = routeToFormValues(routeRecord());
    expect(buildRouteUpdate(route, route)).toEqual({});
    expect(buildRouteUpdate({ ...route, campus_id: "" }, route)).toEqual({ campus_id: null });

    const stop = routeStopToFormValues(routeStop(1, "Main Market"));
    expect(buildRouteStopUpdate(stop, stop)).toEqual({});
    expect(buildRouteStopUpdate({ ...stop, drop_time: "" }, stop)).toEqual({ drop_time: null });
  });

  it("allocates only the slots that changed, null for a cleared one", () => {
    const route = routeRecord({ attendant_id: ATTENDANT_ID });
    const values = routeToAllocateValues(route);

    expect(buildAllocateInput(values, route)).toEqual({});
    expect(buildAllocateInput({ ...values, attendant_id: "" }, route)).toEqual({
      attendant_id: null,
    });
    expect(
      buildAllocateInput({ ...values, vehicle_id: "v9", driver_id: DRIVER_ID }, route),
    ).toEqual({ vehicle_id: "v9" });
  });

  it("sends only the settings that changed", () => {
    const saved = transportSettings({ fee_head_id: FEE_HEAD_ID });
    const values = transportSettingsToFormValues(saved);

    expect(buildTransportSettingsUpdate(values, saved)).toEqual({});
    expect(buildTransportSettingsUpdate({ ...values, fee_head_id: "" }, saved)).toEqual({
      fee_head_id: null,
    });
    expect(
      buildTransportSettingsUpdate({ ...values, billing_starts_on: "2026-10" }, saved),
    ).toEqual({ billing_starts_on: "2026-10-01" });
    expect(buildTransportSettingsUpdate({ ...values, require_approval: true }, saved)).toEqual({
      require_approval: true,
    });
  });

  it("edits a stop's time as HH:MM and clears it as null", () => {
    const values = routeStopToFormValues(routeStop(1, "Main Market"));

    expect(values.pickup_time).toBe("07:30");
    expect(buildRouteStopInput({ ...values, drop_time: "" })).toMatchObject({
      pickup_time: "07:30",
      drop_time: null,
    });
  });
});

describe("the transport forms", () => {
  it("takes a capacity from 1 to the column's limit", () => {
    const schema = createVehicleFormSchema({
      required: "r",
      capacityInvalid: "c",
      dateInvalid: "d",
    });
    const values = vehicleToFormValues(vehicleRecord());
    const isValid = (capacity: string) => schema.safeParse({ ...values, capacity }).success;

    expect(["1", "32767"].map(isValid)).toEqual([true, true]);
    expect(["0", "32768", "4.5", ""].map(isValid)).toEqual([false, false, false, false]);
  });

  it("needs a licence and its expiry from a driver, and from nobody else", () => {
    const schema = createDriverFormSchema({
      staffRequired: "s",
      licenceRequired: "l",
      dateInvalid: "d",
    });
    const values = {
      ...driverToFormValues(driverRecord()),
      license_no: "",
      license_expiry: "",
    };

    const refused = schema.safeParse(values);
    expect(refused.error?.issues.map((issue) => issue.path[0])).toEqual([
      "license_no",
      "license_expiry",
    ]);
    expect(schema.safeParse({ ...values, transport_role: "attendant" }).success).toBe(true);
  });

  it("bounds a stop's coordinates", () => {
    const schema = createRouteStopFormSchema({
      required: "r",
      amountInvalid: "a",
      latitudeInvalid: "lat",
      longitudeInvalid: "lng",
    });
    const values = routeStopToFormValues(routeStop(1, "Main Market"));

    expect(
      schema.safeParse({ ...values, latitude: "31.520400", longitude: "-179.9" }).success,
    ).toBe(true);
    const refused = schema.safeParse({ ...values, latitude: "91", longitude: "181" });
    expect(refused.error?.issues.map((issue) => issue.message)).toEqual(["lat", "lng"]);
  });
});
