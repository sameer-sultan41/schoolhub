import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { Services, type RouteRecord } from "@/services";
import { mocked, pick } from "@/test-fixtures/list-screen";
import {
  ATTENDANT_ID,
  DRIVER_ID,
  driverRecord,
  OTHER_VEHICLE_ID,
  ROUTE_ID,
  routeRecord,
  vehicleRecord,
} from "@/test-fixtures/transport";

import {
  forbidden,
  refusal,
  renderTransport,
  SHARED_RECORD_REFUSAL,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { AllocateRouteDialog } from "../allocate-route-dialog";

jest.mock("next/navigation", () =>
  jest
    .requireActual<{ createNavigationMock: () => unknown }>("@/test-utils")
    .createNavigationMock(),
);

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{
      transportServicesMock: () => unknown;
    }>("../../__tests__/transport-services-mock")
    .transportServicesMock(),
);

const allocateRoute = mocked(Services.transportRoutes.allocateRoute);
const fetchVehicles = mocked(Services.vehicles.fetchActiveVehicles);
const fetchPeople = mocked(Services.drivers.fetchActiveDrivers);
const onOpenChange = jest.fn();

async function renderDialog(route: RouteRecord = routeRecord()) {
  const user = await renderTransport(
    <AllocateRouteDialog open onOpenChange={onOpenChange} route={route} />,
  );
  const dialog = await screen.findByRole("dialog", { name: "Allocate Gulberg" });
  return { user, dialog, save: within(dialog).getByRole("button", { name: "Save" }) };
}

const slot = (name: string) => screen.getByRole("combobox", { name });

async function slotsReady() {
  await waitFor(() => {
    expect(slot("Vehicle")).toBeEnabled();
  });
  await waitFor(() => {
    expect(slot("Driver")).toBeEnabled();
  });
}

describe("allocate route dialog", () => {
  beforeEach(() => {
    stubTransport(
      `/transport/routes/${ROUTE_ID}`,
      "transport.route.view",
      "transport.route.update",
      "transport.vehicle.view",
      "transport.driver.view",
    );
    fetchVehicles.mockResolvedValue([
      vehicleRecord(),
      vehicleRecord({ id: OTHER_VEHICLE_ID, registration_no: "LEC-9", capacity: 14 }),
    ]);
    fetchPeople.mockResolvedValue([
      driverRecord(),
      driverRecord({
        id: ATTENDANT_ID,
        staff_name: "Nadia Bibi",
        employee_number: "EMP-0009",
        transport_role: "attendant",
      }),
    ]);
    allocateRoute.mockResolvedValue(routeRecord());
  });

  it("sends only the slot that changed", async () => {
    const { user, save } = await renderDialog();
    await slotsReady();
    expect(save).toBeDisabled();

    await pick(user, "Vehicle", "LEC-9 (14 seats)");
    await user.click(save);

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(allocateRoute).toHaveBeenCalledWith(ROUTE_ID, { vehicle_id: OTHER_VEHICLE_ID });
    expect(toast.success).toHaveBeenCalledWith("Route allocated.");
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("saves a vehicle with expired papers, and says so", async () => {
    allocateRoute.mockResolvedValue(routeRecord({ warnings: ["vehicle_insurance_expired"] }));
    const { user, save } = await renderDialog();
    await slotsReady();

    await pick(user, "Vehicle", "LEC-9 (14 seats)");
    await user.click(save);

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(toast.success).toHaveBeenCalledWith("Route allocated.");
    expect(toast.warning).toHaveBeenCalledWith("Vehicle insurance expired");
  });

  it("clears a slot with null", async () => {
    const { user, save } = await renderDialog();
    await slotsReady();

    await pick(user, "Driver", "None");
    await user.click(save);

    await waitFor(() => {
      expect(allocateRoute).toHaveBeenCalledWith(ROUTE_ID, { driver_id: null });
    });
  });

  it("offers only drivers to drive, and anyone on the crew to attend", async () => {
    const { user } = await renderDialog();
    await slotsReady();

    await user.click(slot("Driver"));
    expect(await screen.findByRole("option", { name: "Aslam Khan (EMP-0007)" })).toBeVisible();
    expect(screen.queryByRole("option", { name: /Nadia Bibi/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(slot("Attendant"));
    expect(await screen.findByRole("option", { name: "Nadia Bibi (EMP-0009)" })).toBeVisible();
  });

  it.each([
    ["Vehicle", "vehicle_id", "Only an active vehicle can run a route."],
    ["Driver", "driver_id", "Only someone registered as a driver can drive a route."],
    ["Attendant", "attendant_id", "The attendant and the driver must be two people."],
  ])("shows a refusal about the %s under its own slot", async (label, field, issue) => {
    allocateRoute.mockRejectedValue(refusal(field, issue));
    const { user, save } = await renderDialog();
    await slotsReady();
    await pick(user, "Attendant", "Nadia Bibi (EMP-0009)");

    await user.click(save);

    await waitFor(() => {
      expect(slot(label)).toHaveAccessibleDescription(expect.stringContaining(issue) as string);
    });
    for (const other of ["Vehicle", "Driver", "Attendant"].filter((name) => name !== label)) {
      expect(slot(other)).not.toHaveAccessibleDescription(expect.stringContaining(issue) as string);
    }
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("shows the shared route's 403 in the server's words", async () => {
    allocateRoute.mockRejectedValue(forbidden(SHARED_RECORD_REFUSAL));
    const { user, dialog, save } = await renderDialog();
    await slotsReady();
    await pick(user, "Driver", "None");

    await user.click(save);

    expect(await within(dialog).findByText(SHARED_RECORD_REFUSAL)).toBeInTheDocument();
  });

  it("still names a driver who is no longer on offer", async () => {
    fetchPeople.mockResolvedValue([]);
    await renderDialog(routeRecord({ driver_id: DRIVER_ID, driver_name: "Former Driver" }));
    await slotsReady();

    expect(slot("Driver")).toHaveTextContent("Former Driver");
  });

  it("locks the slots whose list the viewer may not read, without asking for it", async () => {
    stubTransport(
      `/transport/routes/${ROUTE_ID}`,
      "transport.route.update",
      "transport.vehicle.view",
    );
    fetchVehicles.mockResolvedValue([vehicleRecord()]);
    await renderDialog();
    await waitFor(() => {
      expect(slot("Vehicle")).toBeEnabled();
    });

    expect(slot("Driver")).toBeDisabled();
    expect(slot("Driver")).toHaveTextContent("Aslam Khan");
    expect(fetchPeople).not.toHaveBeenCalled();
  });

  it("says when a list fails to load", async () => {
    fetchVehicles.mockRejectedValue(new Error("down"));
    const { dialog } = await renderDialog();

    expect(
      await within(dialog).findByText("The vehicles or staff couldn't be loaded."),
    ).toBeInTheDocument();
  });
});
