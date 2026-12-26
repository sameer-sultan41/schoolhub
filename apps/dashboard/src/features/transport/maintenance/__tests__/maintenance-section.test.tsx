import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { todayIsoDate } from "@/lib/helpers";
import { Services } from "@/services";
import { addIsoDays, EXPIRY_WARNING_DAYS } from "@/services/shared/transport";
import { lastArg, mocked, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import {
  CAMPUS_ID,
  MAINTENANCE_ID,
  maintenanceRecord,
  OTHER_VEHICLE_ID,
  VEHICLE_ID,
  vehicleRecord,
} from "@/test-fixtures/transport";

import { heldReply, pickIn } from "../../__tests__/rides-test-support";
import {
  forbidden,
  MODULE_OFF,
  moduleDisabled,
  NO_PERMISSION,
  refusal,
  renderTransport,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { MaintenanceSection } from "../maintenance-section";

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

const service = Services.vehicleMaintenance;
const fetchPage = mocked(service.fetchMaintenancePage);
const createMaintenance = mocked(service.createMaintenance);
const updateMaintenance = mocked(service.updateMaintenance);
const startMaintenance = mocked(service.startMaintenance);
const cancelMaintenance = mocked(service.cancelMaintenance);
const correctOdometer = mocked(service.correctOdometer);
const fetchSuppliers = mocked(Services.suppliers.fetchAllSuppliers);

const SUPPLIER_ID = "89898989-0000-4000-8000-000000000001";
const OLD_SUPPLIER_ID = "89898989-0000-4000-8000-000000000002";
const today = todayIsoDate();
const MANAGER_KEYS = [
  "transport.maintenance.view",
  "transport.maintenance.create",
  "transport.maintenance.update",
  "transport.vehicle.view",
] as const;

const supplier = {
  id: SUPPLIER_ID,
  name: "Lahore Motors",
  status: "active",
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
} as const;

const closedSupplier = {
  ...supplier,
  id: "89898989-0000-4000-8000-000000000003",
  name: "Shut Down Motors",
  status: "inactive",
} as const;

const renderMaintenance = () => renderTransport(<MaintenanceSection />);

/** Opens a row action's dialog by the button's name. */
async function openDialog(button: string, role: "dialog" | "alertdialog" = "dialog") {
  const user = await renderMaintenance();
  await user.click(await screen.findByRole("button", { name: button }));
  return { user, dialog: await screen.findByRole(role) };
}

describe("maintenance section", () => {
  beforeEach(() => {
    stubTransport("/transport/maintenance", ...MANAGER_KEYS);
    fetchPage.mockResolvedValue(numberedPage([maintenanceRecord()]));
    mocked(Services.vehicles.fetchAllVehicles).mockResolvedValue([
      vehicleRecord(),
      vehicleRecord({ id: OTHER_VEHICLE_ID, registration_no: "OLD-1", status: "retired" }),
    ]);
  });

  it("is busy, and not empty, while the jobs load", async () => {
    fetchPage.mockReturnValue(new Promise(() => undefined));
    await renderMaintenance();

    expect(screen.getByRole("table", { name: "Maintenance" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("No maintenance yet")).not.toBeInTheDocument();
  });

  it("says when there is no job, and when none matches a filter", async () => {
    fetchPage.mockResolvedValue(numberedPage([]));
    const user = await renderMaintenance();

    expect(await screen.findByText("No maintenance yet")).toBeInTheDocument();
    await pick(user, "Status", "Completed");
    expect(await screen.findByText("Nothing matches")).toBeInTheDocument();
  });

  it.each([
    ["an outage", new Error("down"), "The maintenance couldn't be loaded."],
    ["a missing permission", forbidden(), NO_PERMISSION],
    ["a switched-off module", moduleDisabled(), MODULE_OFF],
  ])("explains %s and offers a retry", async (_case, error, message) => {
    fetchPage.mockRejectedValueOnce(error);
    const user = await renderMaintenance();

    expect(await screen.findByText(message)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("LEB-1234")).toBeInTheDocument();
  });

  // A filter left out of the query key would show the previous filter's rows (L149).
  it.each([
    ["Status", "In progress", "status", { status: "in_progress" }],
    ["Type of work", "Repair", "type", { maintenanceType: "repair" }],
    ["Vehicle", "OLD-1", "vehicle", { vehicleId: OTHER_VEHICLE_ID }],
    ["Campus", "Main campus", "campus", { campusId: CAMPUS_ID }],
    [
      "Due again",
      "Due within 30 days or late",
      "due",
      { dueBy: addIsoDays(today, EXPIRY_WARNING_DAYS) },
    ],
  ])("reads the jobs again for the %s filter", async (label, option, param, sent) => {
    const user = await renderMaintenance();
    await screen.findByText("LEB-1234");

    await pick(user, label, option);

    await waitFor(() => {
      expect(lastArg(fetchPage)).toEqual(expect.objectContaining(sent));
    });
    expect(urlParam(param)).toBeTruthy();
  });

  it.each([
    ["Done from", { performedOnGte: "2026-11-01" }],
    ["Done until", { performedOnLte: "2026-11-01" }],
  ])("reads the jobs again for %s", async (label, sent) => {
    await renderMaintenance();
    await screen.findByText("LEB-1234");

    fireEvent.change(screen.getByLabelText(label), { target: { value: "2026-11-01" } });

    await waitFor(() => {
      expect(lastArg(fetchPage)).toEqual(expect.objectContaining(sent));
    });
  });

  it.each([
    ["scheduled", ["Edit", "Start", "Complete", "Cancel"]],
    ["in_progress", ["Edit", "Complete", "Cancel"]],
    ["completed", ["Correct"]],
    ["canceled", []],
  ] as const)("offers on a %s job only what still applies", async (status, actions) => {
    fetchPage.mockResolvedValue(numberedPage([maintenanceRecord({ status })]));
    await renderMaintenance();
    await screen.findByText("LEB-1234");

    const names = rowOf("LEB-1234")
      .queryAllByRole("button")
      .map((button) => button.getAttribute("aria-label")?.split(" ")[0]);
    expect(names).toEqual(actions);
  });

  it("marks only completed work whose cost finance never received", async () => {
    const done = { status: "completed", cost: "500.00" } as const;
    fetchPage.mockResolvedValue(
      numberedPage([
        maintenanceRecord({ ...done, vehicle_registration_no: "UNSENT-1" }),
        maintenanceRecord({
          ...done,
          id: "78787878-0000-4000-8000-000000000002",
          vehicle_registration_no: "SENT-1",
          expense_id: "90909090-0000-4000-8000-000000000001",
        }),
        maintenanceRecord({
          id: "78787878-0000-4000-8000-000000000003",
          vehicle_registration_no: "FREE-1",
          status: "completed",
          cost: "0.00",
        }),
      ]),
    );
    await renderMaintenance();
    await screen.findByText("UNSENT-1");

    expect(rowOf("UNSENT-1").getByText("Not sent to finance")).toBeInTheDocument();
    expect(rowOf("SENT-1").queryByText("Not sent to finance")).not.toBeInTheDocument();
    expect(rowOf("FREE-1").queryByText("Not sent to finance")).not.toBeInTheDocument();
  });

  it("shows a viewer no write control, and no vehicle filter without the vehicle key", async () => {
    stubTransport("/transport/maintenance", "transport.maintenance.view");
    fetchPage.mockResolvedValue(numberedPage([maintenanceRecord()]));
    await renderMaintenance();
    await screen.findByText("LEB-1234");

    expect(
      screen.queryByRole("button", { name: /Add maintenance|LEB-1234/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Vehicle" })).not.toBeInTheDocument();
    expect(Services.vehicles.fetchAllVehicles).not.toHaveBeenCalled();
  });

  it("plans a job on a vehicle in service", async () => {
    createMaintenance.mockResolvedValue(maintenanceRecord());
    const { user, dialog } = await openDialog("Add maintenance");
    const vehicle = within(dialog).getByRole("combobox", { name: "Vehicle" });
    await waitFor(() => {
      expect(vehicle).toBeEnabled();
    });
    await user.click(vehicle);
    expect(screen.queryByRole("option", { name: "OLD-1" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: "LEB-1234" }));
    await user.type(within(dialog).getByLabelText("Repeat every (months)"), "6");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createMaintenance).toHaveBeenCalledWith({
        vehicle_id: VEHICLE_ID,
        maintenance_type: "service",
        description: "",
        scheduled_on: null,
        repeat_months: 6,
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Maintenance saved.");
  });

  it("refuses a job with no vehicle or a wrong repeat without calling the API", async () => {
    const { user, dialog } = await openDialog("Add maintenance");
    await user.type(within(dialog).getByLabelText("Repeat every (months)"), "121");

    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText("Choose a vehicle.")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Enter a whole number of months from 1 to 120."),
    ).toBeInTheDocument();
    expect(createMaintenance).not.toHaveBeenCalled();
  });

  it("never sends the vehicle or an unchanged workshop on an edit", async () => {
    updateMaintenance.mockResolvedValue(maintenanceRecord());
    const { user, dialog } = await openDialog("Edit LEB-1234's maintenance");
    expect(within(dialog).getByRole("combobox", { name: "Vehicle" })).toBeDisabled();

    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateMaintenance).toHaveBeenCalledWith(MAINTENANCE_ID, {
        maintenance_type: "service",
        description: "Oil change",
        scheduled_on: "2026-12-20",
        repeat_months: null,
      });
    });
  });

  describe("the workshop", () => {
    beforeEach(() => {
      stubTransport("/transport/maintenance", ...MANAGER_KEYS, "inventory.supplier.view");
      fetchPage.mockResolvedValue(
        numberedPage([
          maintenanceRecord({ supplier_id: OLD_SUPPLIER_ID, supplier_name: "Closed Garage" }),
        ]),
      );
      fetchSuppliers.mockResolvedValue({ items: [supplier, closedSupplier], isTruncated: false });
      updateMaintenance.mockResolvedValue(maintenanceRecord());
    });

    it("keeps the job's own, though inactive, and sends a new pick", async () => {
      const { user, dialog } = await openDialog("Edit LEB-1234's maintenance");
      expect(await within(dialog).findByRole("combobox", { name: "Workshop" })).toHaveTextContent(
        "Closed Garage",
      );

      await pickIn(user, dialog, "Workshop", "Lahore Motors");
      await user.click(within(dialog).getByRole("button", { name: "Save" }));

      await waitFor(() => {
        expect(updateMaintenance.mock.calls[0]?.[1]).toMatchObject({ supplier_id: SUPPLIER_ID });
      });
    });

    it("offers no inactive supplier", async () => {
      const { user, dialog } = await openDialog("Edit LEB-1234's maintenance");

      await user.click(await within(dialog).findByRole("combobox", { name: "Workshop" }));

      expect(await screen.findByRole("option", { name: "Lahore Motors" })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: "Shut Down Motors" })).not.toBeInTheDocument();
    });

    it("says when the school has more suppliers than are listed", async () => {
      fetchSuppliers.mockResolvedValue({ items: [supplier], isTruncated: true });
      const { dialog } = await openDialog("Edit LEB-1234's maintenance");

      expect(
        await within(dialog).findByText("Only the first 1 suppliers are listed."),
      ).toBeInTheDocument();
    });

    it("is not asked while inventory is off", async () => {
      fetchSuppliers.mockRejectedValue(moduleDisabled());
      const { dialog } = await openDialog("Edit LEB-1234's maintenance");
      await waitFor(() => {
        expect(fetchSuppliers).toHaveBeenCalled();
      });

      expect(within(dialog).queryByRole("combobox", { name: "Workshop" })).not.toBeInTheDocument();
      expect(within(dialog).queryByText(MODULE_OFF)).not.toBeInTheDocument();
    });

    it("says when the workshops cannot be loaded", async () => {
      fetchSuppliers.mockRejectedValue(new Error("down"));
      const { dialog } = await openDialog("Edit LEB-1234's maintenance");

      expect(
        await within(dialog).findByText("The workshops couldn't be loaded."),
      ).toBeInTheDocument();
    });
  });

  it.each([
    ["Vehicle", "vehicle_id", "A retired vehicle takes no new maintenance."],
    ["the form", "status", "Completed or canceled maintenance cannot be changed."],
  ])("shows a refusal of %s, keeps the form open and reads again", async (_on, field, issue) => {
    updateMaintenance.mockRejectedValue(refusal(field, issue));
    const { user, dialog } = await openDialog("Edit LEB-1234's maintenance");
    const reads = fetchPage.mock.calls.length;

    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText(issue)).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchPage.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it("starts a job from today once, though Start is clicked twice", async () => {
    const reply = heldReply(maintenanceRecord({ status: "in_progress" }));
    startMaintenance.mockReturnValue(reply.pending);
    const { user, dialog } = await openDialog("Start LEB-1234's maintenance");
    const reads = fetchPage.mock.calls.length;

    await user.dblClick(within(dialog).getByRole("button", { name: "Start work" }));
    reply.finish();

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("LEB-1234 is off the road.");
    });
    expect(startMaintenance.mock.calls).toEqual([[MAINTENANCE_ID, today]]);
    await waitFor(() => {
      expect(fetchPage.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it("puts a refused first day under its field and reads again", async () => {
    startMaintenance.mockRejectedValue(refusal("down_from", "This date cannot be after today."));
    const { user, dialog } = await openDialog("Start LEB-1234's maintenance");
    const reads = fetchPage.mock.calls.length;

    await user.click(within(dialog).getByRole("button", { name: "Start work" }));

    await waitFor(() => {
      expect(within(dialog).getByLabelText("First day off the road")).toBeInvalid();
    });
    expect(within(dialog).getByText("This date cannot be after today.")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchPage.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it("cancels a job after a confirm", async () => {
    cancelMaintenance.mockResolvedValue(maintenanceRecord({ status: "canceled" }));
    const { user, dialog } = await openDialog("Cancel LEB-1234's maintenance", "alertdialog");
    expect(cancelMaintenance).not.toHaveBeenCalled();
    const reads = fetchPage.mock.calls.length;

    await user.click(within(dialog).getByRole("button", { name: "Cancel maintenance" }));

    await waitFor(() => {
      expect(cancelMaintenance).toHaveBeenCalledWith(MAINTENANCE_ID);
    });
    await waitFor(() => {
      expect(fetchPage.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it("explains a refused cancel and reads again", async () => {
    const issue = "Completed or canceled maintenance cannot be changed.";
    cancelMaintenance.mockRejectedValue(refusal("status", issue));
    const { user, dialog } = await openDialog("Cancel LEB-1234's maintenance", "alertdialog");
    const reads = fetchPage.mock.calls.length;

    await user.click(within(dialog).getByRole("button", { name: "Cancel maintenance" }));

    expect(await within(dialog).findByText(issue)).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchPage.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  describe("a wrong odometer reading", () => {
    beforeEach(() => {
      fetchPage.mockResolvedValue(
        numberedPage([maintenanceRecord({ status: "completed", odometer_km: 990000 })]),
      );
    });

    async function correctTo(reading: string) {
      const opened = await openDialog("Correct LEB-1234's odometer reading");
      const input = within(opened.dialog).getByLabelText("Odometer (km)");
      expect(input).toHaveValue("990000");
      await opened.user.clear(input);
      await opened.user.type(input, reading);
      await opened.user.click(within(opened.dialog).getByRole("button", { name: "Save" }));
      return opened;
    }

    it("is corrected", async () => {
      correctOdometer.mockResolvedValue(maintenanceRecord());
      await correctTo("99000");

      await waitFor(() => {
        expect(correctOdometer).toHaveBeenCalledWith(MAINTENANCE_ID, 99000);
      });
    });

    it("keeps the server's refusal under the field", async () => {
      const issue = "This does not fit the 98000 km read on 2026-11-01.";
      correctOdometer.mockRejectedValue(refusal("odometer_km", issue));
      const { dialog } = await correctTo("5");

      expect(await within(dialog).findByText(issue)).toBeInTheDocument();
      expect(within(dialog).getByLabelText("Odometer (km)")).toBeInvalid();
    });

    it("is refused without a call when it is not a whole number", async () => {
      const { dialog } = await correctTo("12.5");

      expect(
        await within(dialog).findByText("Enter a whole number from 0 to 2,147,483,647."),
      ).toBeInTheDocument();
      expect(correctOdometer).not.toHaveBeenCalled();
    });
  });
});
