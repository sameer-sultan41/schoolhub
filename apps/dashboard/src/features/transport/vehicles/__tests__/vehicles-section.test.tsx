import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { todayIsoDate } from "@/lib/helpers";
import { Services } from "@/services";
import { addIsoDays, EXPIRY_WARNING_DAYS } from "@/services/shared/transport";
import { lastArg, mocked, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { CAMPUS_ID, OTHER_VEHICLE_ID, VEHICLE_ID, vehicleRecord } from "@/test-fixtures/transport";

import {
  conflict,
  forbidden,
  MODULE_OFF,
  moduleDisabled,
  NO_PERMISSION,
  notFound,
  NOT_FOUND,
  refusal,
  renderTransport,
  SHARED_RECORD_REFUSAL,
  stubInactiveCampuses,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { VehiclesSection } from "../vehicles-section";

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

const fetchPage = mocked(Services.vehicles.fetchVehiclePage);
const createVehicle = mocked(Services.vehicles.createVehicle);
const updateVehicle = mocked(Services.vehicles.updateVehicle);
const retireVehicle = mocked(Services.vehicles.retireVehicle);
const documentUrl = mocked(Services.vehicles.fetchVehicleDocumentUrl);

const today = todayIsoDate();

function renderVehicles() {
  return renderTransport(<VehiclesSection />);
}

describe("vehicles section", () => {
  beforeEach(() => {
    stubTransport(
      "/transport/vehicles",
      "transport.vehicle.view",
      "transport.vehicle.create",
      "transport.vehicle.update",
      "transport.vehicle.delete",
    );
    fetchPage.mockResolvedValue(numberedPage([vehicleRecord()]));
  });

  it("is busy, and not empty, while the fleet loads", async () => {
    fetchPage.mockReturnValue(new Promise(() => undefined));
    await renderVehicles();

    expect(screen.getByRole("table", { name: "Vehicles" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("No vehicles yet")).not.toBeInTheDocument();
  });

  it("says when there is no vehicle, and when none matches a filter", async () => {
    fetchPage.mockResolvedValue(numberedPage([]));
    const user = await renderVehicles();

    expect(await screen.findByText("No vehicles yet")).toBeInTheDocument();
    await pick(user, "Status", "Retired");
    expect(await screen.findByText("Nothing matches")).toBeInTheDocument();
  });

  it.each([
    ["an outage", new Error("down"), "The vehicles couldn't be loaded."],
    ["a missing permission", forbidden(), NO_PERMISSION],
    ["a switched-off module", moduleDisabled(), MODULE_OFF],
  ])("explains %s and offers a retry", async (_case, error, message) => {
    fetchPage.mockRejectedValueOnce(error);
    const user = await renderVehicles();

    expect(await screen.findByText(message)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("LEB-1234")).toBeInTheDocument();
  });

  it("marks an expired date and one due within 30 days, and neither on a retired vehicle", async () => {
    fetchPage.mockResolvedValue(
      numberedPage([
        vehicleRecord({
          insurance_expiry: addIsoDays(today, -1),
          fitness_expiry: addIsoDays(today, EXPIRY_WARNING_DAYS),
        }),
        vehicleRecord({
          id: OTHER_VEHICLE_ID,
          registration_no: "OLD-1",
          status: "retired",
          insurance_expiry: addIsoDays(today, -90),
        }),
      ]),
    );
    await renderVehicles();
    await screen.findByText("LEB-1234");

    expect(rowOf("LEB-1234").getByText("Expired")).toBeInTheDocument();
    expect(rowOf("LEB-1234").getByText("Due soon")).toBeInTheDocument();
    expect(rowOf("OLD-1").queryByText("Expired")).not.toBeInTheDocument();
    expect(rowOf("OLD-1").queryByRole("button", { name: /Edit|Retire/ })).not.toBeInTheDocument();
  });

  it("shows no write control to a viewer", async () => {
    stubTransport("/transport/vehicles", "transport.vehicle.view");
    fetchPage.mockResolvedValue(numberedPage([vehicleRecord({ insurance_file_id: "f1" })]));
    await renderVehicles();
    await screen.findByText("LEB-1234");

    expect(
      screen.queryByRole("button", { name: /Add vehicle|Edit LEB|Retire LEB/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download LEB-1234's insurance" }),
    ).toBeInTheDocument();
  });

  // A filter left out of the query key would show the previous filter's rows (L149).
  it.each([
    ["Status", "In maintenance", "status", { status: "in_maintenance" }],
    ["Vehicle type", "Van", "type", { vehicleType: "van" }],
    ["Campus", "Main campus", "campus", { campusId: CAMPUS_ID }],
    [
      "Expiry",
      "Insurance due or expired",
      "due",
      { insuranceExpiryLte: addIsoDays(today, EXPIRY_WARNING_DAYS) },
    ],
    [
      "Expiry",
      "Fitness due or expired",
      "due",
      { fitnessExpiryLte: addIsoDays(today, EXPIRY_WARNING_DAYS) },
    ],
  ])("reads the fleet again for the %s filter (%s)", async (label, option, param, sent) => {
    const user = await renderVehicles();
    await screen.findByText("LEB-1234");

    await pick(user, label, option);

    await waitFor(() => {
      expect(lastArg(fetchPage)).toEqual(expect.objectContaining(sent));
    });
    expect(urlParam(param)).toBeTruthy();
  });

  it("adds a vehicle, shared by every campus unless one is chosen", async () => {
    createVehicle.mockResolvedValue(vehicleRecord());
    const user = await renderVehicles();

    await user.click(screen.getByRole("button", { name: "Add vehicle" }));
    const dialog = await screen.findByRole("dialog", { name: "Add vehicle" });
    await user.type(within(dialog).getByLabelText("Registration number"), "LEC-9");
    await user.type(within(dialog).getByLabelText("Seats"), "14");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createVehicle).toHaveBeenCalledWith({
        registration_no: "LEC-9",
        vehicle_type: "bus",
        make_model: "",
        capacity: 14,
        campus_id: null,
        ownership: "owned",
        insurance_expiry: null,
        fitness_expiry: null,
        registration_file_id: null,
        insurance_file_id: null,
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Vehicle saved.");
  });

  it("offers the active campuses and the vehicle's own, though that one is inactive", async () => {
    stubInactiveCampuses();
    const user = await renderVehicles();
    await user.click(await screen.findByRole("button", { name: "Edit LEB-1234" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit vehicle" });
    const campus = within(dialog).getByRole("combobox", { name: "Campus" });
    await waitFor(() => {
      expect(campus).toHaveTextContent("Main campus");
    });

    await user.click(campus);

    expect(await screen.findByRole("option", { name: "North campus" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Main campus" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Closed campus" })).not.toBeInTheDocument();
  });

  it("says in the vehicle form when the campuses cannot be loaded", async () => {
    mocked(Services.dashboard.fetchCampuses).mockRejectedValue(new Error("down"));
    const user = await renderVehicles();
    await user.click(await screen.findByRole("button", { name: "Edit LEB-1234" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit vehicle" });

    expect(await within(dialog).findByText("The campuses couldn't be loaded.")).toBeInTheDocument();
  });

  it("refuses an empty vehicle without calling the API", async () => {
    const user = await renderVehicles();

    await user.click(screen.getByRole("button", { name: "Add vehicle" }));
    const dialog = await screen.findByRole("dialog", { name: "Add vehicle" });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(
      await within(dialog).findByText("Enter a whole number from 1 to 32,767."),
    ).toBeInTheDocument();
    expect(createVehicle).not.toHaveBeenCalled();
  });

  it.each([
    ["a shared vehicle's 403", forbidden(SHARED_RECORD_REFUSAL), SHARED_RECORD_REFUSAL],
    [
      "a duplicate registration's 409",
      conflict("Another vehicle in the fleet already has this registration number."),
      "Another vehicle in the fleet already has this registration number.",
    ],
    ["a vehicle that is gone", notFound(), NOT_FOUND],
  ])("keeps the form open and explains %s", async (_case, error, message) => {
    updateVehicle.mockRejectedValue(error);
    const user = await renderVehicles();
    await user.click(await screen.findByRole("button", { name: "Edit LEB-1234" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit vehicle" });

    await user.type(within(dialog).getByLabelText("Registration number"), "5");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText(message)).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("puts an uploaded document on the vehicle, and leaves the other alone", async () => {
    fetchPage.mockResolvedValue(numberedPage([vehicleRecord({ insurance_file_id: "f-old" })]));
    mocked(Services.files.uploadFile).mockResolvedValue("f-new");
    updateVehicle.mockResolvedValue(vehicleRecord());
    const user = await renderVehicles();
    await user.click(await screen.findByRole("button", { name: "Edit LEB-1234" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit vehicle" });
    expect(within(dialog).getByText("Document on file")).toBeInTheDocument();

    await user.upload(
      within(dialog).getByLabelText("Registration document"),
      new File(["pdf"], "book.pdf", { type: "application/pdf" }),
    );
    expect(await within(dialog).findByText("book.pdf")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateVehicle).toHaveBeenCalledTimes(1);
    });
    expect(updateVehicle).toHaveBeenCalledWith(VEHICLE_ID, { registration_file_id: "f-new" });
  });

  it("sends only the field that was edited, and nothing until one is", async () => {
    updateVehicle.mockResolvedValue(vehicleRecord());
    const user = await renderVehicles();
    await user.click(await screen.findByRole("button", { name: "Edit LEB-1234" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit vehicle" });
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    await user.type(within(dialog).getByLabelText("Registration number"), "5");
    await user.click(save);

    await waitFor(() => {
      expect(updateVehicle).toHaveBeenCalledWith(VEHICLE_ID, { registration_no: "LEB-12345" });
    });
  });

  it("holds Save while a document uploads", async () => {
    mocked(Services.files.uploadFile).mockReturnValue(new Promise(() => undefined));
    const user = await renderVehicles();
    await user.click(await screen.findByRole("button", { name: "Edit LEB-1234" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit vehicle" });

    await user.upload(
      within(dialog).getByLabelText("Insurance document"),
      new File(["pdf"], "policy.pdf", { type: "application/pdf" }),
    );

    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    });
  });

  it("reads a document's link on the click, and says when it fails", async () => {
    fetchPage.mockResolvedValue(numberedPage([vehicleRecord({ registration_file_id: "f1" })]));
    documentUrl.mockRejectedValue(new Error("down"));
    const user = await renderVehicles();
    const download = await screen.findByRole("button", {
      name: "Download LEB-1234's registration",
    });
    expect(documentUrl).not.toHaveBeenCalled();

    await user.click(download);

    expect(documentUrl).toHaveBeenCalledWith(VEHICLE_ID, "registration");
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("The document couldn't be downloaded.");
    });
  });

  it("retires a vehicle after a confirm, then reads the fleet again", async () => {
    retireVehicle.mockResolvedValue(vehicleRecord({ status: "retired" }));
    const user = await renderVehicles();
    await user.click(await screen.findByRole("button", { name: "Retire LEB-1234" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Retire LEB-1234?" });
    expect(retireVehicle).not.toHaveBeenCalled();
    const reads = fetchPage.mock.calls.length;

    await user.click(within(confirm).getByRole("button", { name: "Retire vehicle" }));

    await waitFor(() => {
      expect(fetchPage.mock.calls.length).toBeGreaterThan(reads);
    });
    expect(retireVehicle).toHaveBeenCalledWith(VEHICLE_ID);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it.each([
    ["a shared vehicle", forbidden(SHARED_RECORD_REFUSAL), SHARED_RECORD_REFUSAL],
    [
      "one already retired",
      refusal("non_field", "A retired vehicle cannot be changed."),
      "A retired vehicle cannot be changed.",
    ],
  ])("keeps the retire confirm open and explains %s", async (_case, error, message) => {
    retireVehicle.mockRejectedValue(error);
    const user = await renderVehicles();
    await user.click(await screen.findByRole("button", { name: "Retire LEB-1234" }));
    const confirm = await screen.findByRole("alertdialog");

    await user.click(within(confirm).getByRole("button", { name: "Retire vehicle" }));

    expect(await within(confirm).findByText(message)).toBeInTheDocument();
  });
});
