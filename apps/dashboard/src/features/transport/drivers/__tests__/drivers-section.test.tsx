import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { todayIsoDate } from "@/lib/helpers";
import { Services } from "@/services";
import type { StaffDirectoryRecord } from "@/services/modules/staff/staff-type";
import { addIsoDays, EXPIRY_WARNING_DAYS } from "@/services/shared/transport";
import { lastArg, mocked, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import {
  ATTENDANT_ID,
  CAMPUS_ID,
  DRIVER_ID,
  driverRecord,
  STAFF_ID,
} from "@/test-fixtures/transport";

import {
  conflict,
  forbidden,
  MODULE_OFF,
  moduleDisabled,
  NO_PERMISSION,
  refusal,
  renderTransport,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { DriversSection } from "../drivers-section";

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

const fetchPage = mocked(Services.drivers.fetchDriverPage);
const createDriver = mocked(Services.drivers.createDriver);
const updateDriver = mocked(Services.drivers.updateDriver);

const today = todayIsoDate();
const DUPLICATE = "This staff member already has a transport record.";

function renderDrivers() {
  return renderTransport(<DriversSection />);
}

describe("drivers section", () => {
  beforeEach(() => {
    stubTransport(
      "/transport/drivers",
      "transport.driver.view",
      "transport.driver.create",
      "transport.driver.update",
    );
    fetchPage.mockResolvedValue(numberedPage([driverRecord()]));
    mocked(Services.staff.fetchStaffPage).mockResolvedValue(
      numberedPage([
        {
          id: STAFF_ID,
          first_name: "Aslam",
          last_name: "Khan",
          designation_name: "Driver",
        } as StaffDirectoryRecord,
      ]),
    );
  });

  it("is busy, and not empty, while the staff load", async () => {
    fetchPage.mockReturnValue(new Promise(() => undefined));
    await renderDrivers();

    expect(screen.getByRole("table", { name: "Drivers and attendants" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(screen.queryByText("No transport staff yet")).not.toBeInTheDocument();
  });

  it("says when nobody is registered", async () => {
    fetchPage.mockResolvedValue(numberedPage([]));
    await renderDrivers();

    expect(await screen.findByText("No transport staff yet")).toBeInTheDocument();
  });

  it.each([
    ["an outage", new Error("down"), "The transport staff couldn't be loaded."],
    ["a missing permission", forbidden(), NO_PERMISSION],
    ["a switched-off module", moduleDisabled(), MODULE_OFF],
  ])("explains %s", async (_case, error, message) => {
    fetchPage.mockRejectedValue(error);
    await renderDrivers();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("marks an expired licence, but not an inactive record's", async () => {
    fetchPage.mockResolvedValue(
      numberedPage([
        driverRecord({ license_expiry: addIsoDays(today, -1) }),
        driverRecord({
          id: ATTENDANT_ID,
          staff_name: "Former Driver",
          status: "inactive",
          license_expiry: addIsoDays(today, -1),
        }),
      ]),
    );
    await renderDrivers();
    await screen.findByText("Aslam Khan");

    expect(rowOf("Aslam Khan").getByText("Expired")).toBeInTheDocument();
    expect(rowOf("Former Driver").queryByText("Expired")).not.toBeInTheDocument();
  });

  it("shows no write control to a viewer", async () => {
    stubTransport("/transport/drivers", "transport.driver.view");
    fetchPage.mockResolvedValue(numberedPage([driverRecord()]));
    await renderDrivers();
    await screen.findByText("Aslam Khan");

    expect(
      screen.queryByRole("button", { name: /Register staff member|Edit Aslam/ }),
    ).not.toBeInTheDocument();
  });

  // A filter left out of the query key would show the previous filter's rows (L149).
  it.each([
    ["Role", "Attendant", "role", { transportRole: "attendant" }],
    ["Status", "Inactive", "status", { status: "inactive" }],
    ["Campus", "Main campus", "campus", { campusId: CAMPUS_ID }],
    [
      "Expiry",
      "Licence due or expired",
      "due",
      { status: "active", licenseExpiryLte: addIsoDays(today, EXPIRY_WARNING_DAYS) },
    ],
  ])("reads the staff again for the %s filter", async (label, option, param, sent) => {
    const user = await renderDrivers();
    await screen.findByText("Aslam Khan");

    await pick(user, label, option);

    await waitFor(() => {
      expect(lastArg(fetchPage)).toEqual(expect.objectContaining(sent));
    });
    expect(urlParam(param)).toBeTruthy();
  });

  it("registers a picked staff member as an attendant, with no licence", async () => {
    createDriver.mockResolvedValue(driverRecord());
    const user = await renderDrivers();
    await user.click(screen.getByRole("button", { name: "Register staff member" }));
    const dialog = await screen.findByRole("dialog", { name: "Register staff member" });

    await user.click(
      within(dialog).getByRole("button", { name: "Staff member Choose staff member" }),
    );
    await user.click(await screen.findByRole("button", { name: /^Aslam Khan/ }));
    await pick(user, "Role", "Attendant");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createDriver).toHaveBeenCalledWith({
        staff_id: STAFF_ID,
        transport_role: "attendant",
        license_no: "",
        license_type: "",
        license_expiry: null,
        verification_date: null,
        status: "active",
      });
    });
  });

  it("asks for the staff member and a driver's licence before calling the API", async () => {
    const user = await renderDrivers();
    await user.click(screen.getByRole("button", { name: "Register staff member" }));
    const dialog = await screen.findByRole("dialog", { name: "Register staff member" });

    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(
        within(dialog).getByRole("button", { name: "Staff member Choose staff member" }),
      ).toHaveAccessibleDescription("Choose a staff member.");
    });
    for (const label of ["Licence number", "Licence expires"]) {
      expect(within(dialog).getByLabelText(label)).toHaveAccessibleDescription(
        "A driver needs a licence number and an expiry date.",
      );
    }
    expect(createDriver).not.toHaveBeenCalled();
  });

  it("edits a record without a staff picker, and sends only what changed", async () => {
    updateDriver.mockResolvedValue(driverRecord({ status: "inactive" }));
    const user = await renderDrivers();
    await user.click(await screen.findByRole("button", { name: "Edit Aslam Khan" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Aslam Khan" });
    expect(
      within(dialog).queryByRole("button", { name: "Staff member Choose staff member" }),
    ).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Inactive" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateDriver).toHaveBeenCalledTimes(1);
    });
    expect(updateDriver).toHaveBeenCalledWith(DRIVER_ID, { status: "inactive" });
    expect(toast.success).toHaveBeenCalledWith("Transport record saved.");
  });

  it.each([
    [
      "the licence rule",
      refusal("license_expiry", "An active driver's licence must expire after today."),
      "An active driver's licence must expire after today.",
    ],
    ["a duplicate's own sentence", conflict(DUPLICATE), DUPLICATE],
    [
      "a staff member who left",
      refusal("staff_id", "This staff member has left the school."),
      "This staff member has left the school.",
    ],
  ])("keeps the form open and shows %s", async (_case, error, message) => {
    updateDriver.mockRejectedValue(error);
    const user = await renderDrivers();
    await user.click(await screen.findByRole("button", { name: "Edit Aslam Khan" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Aslam Khan" });
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    await user.type(within(dialog).getByLabelText("Licence number"), "9");
    await user.click(save);

    expect(await within(dialog).findByText(message)).toBeInTheDocument();
  });
});
