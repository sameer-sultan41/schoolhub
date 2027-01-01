import { screen, waitFor, within } from "@testing-library/react";

import { transportRoutePath } from "@/config/paths";
import { Services } from "@/services";
import { lastArg, mocked, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { CAMPUS_ID, ROUTE_ID, routeRecord } from "@/test-fixtures/transport";

import {
  conflict,
  forbidden,
  MODULE_OFF,
  moduleDisabled,
  NO_PERMISSION,
  NOT_FOUND,
  notFound,
  renderTransport,
  SHARED_RECORD_REFUSAL,
  stubInactiveCampuses,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { RoutesSection } from "../routes-section";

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

const fetchPage = mocked(Services.transportRoutes.fetchRoutePage);
const createRoute = mocked(Services.transportRoutes.createRoute);
const updateRoute = mocked(Services.transportRoutes.updateRoute);
const deleteRoute = mocked(Services.transportRoutes.deleteRoute);

const renderRoutes = () => renderTransport(<RoutesSection />);

describe("routes section", () => {
  beforeEach(() => {
    stubTransport(
      "/transport/routes",
      "transport.route.view",
      "transport.route.create",
      "transport.route.update",
      "transport.route.delete",
    );
    fetchPage.mockResolvedValue(numberedPage([routeRecord()]));
  });

  it("is busy, and not empty, while the routes load", async () => {
    fetchPage.mockReturnValue(new Promise(() => undefined));
    await renderRoutes();

    expect(screen.getByRole("table", { name: "Routes" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("No routes yet")).not.toBeInTheDocument();
  });

  it.each([
    ["an outage", new Error("down"), "The routes couldn't be loaded."],
    ["a missing permission", forbidden(), NO_PERMISSION],
    ["a switched-off module", moduleDisabled(), MODULE_OFF],
  ])("explains %s", async (_case, error, message) => {
    fetchPage.mockRejectedValue(error);
    await renderRoutes();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("shows each route's cover, every reason it is uncovered, and the seats taken", async () => {
    fetchPage.mockResolvedValue(
      numberedPage([
        routeRecord(),
        routeRecord({
          id: "r2",
          name: "Johar Town",
          vehicle_id: null,
          vehicle_registration_no: null,
          vehicle_capacity: null,
          rider_count: 7,
          uncovered_reasons: ["no_vehicle", "driver_wrong_role"],
        }),
        routeRecord({
          id: "r3",
          name: "Old route",
          status: "inactive",
          uncovered_reasons: ["no_driver"],
        }),
      ]),
    );
    await renderRoutes();
    await screen.findByText("Gulberg");

    expect(rowOf("Gulberg").getByText("Covered")).toBeInTheDocument();
    expect(rowOf("Gulberg").getByText("12 of 40")).toBeInTheDocument();
    expect(rowOf("Johar Town").getByText("7")).toBeInTheDocument();
    expect(rowOf("Gulberg").getByRole("link", { name: "Gulberg" })).toHaveAttribute(
      "href",
      transportRoutePath(ROUTE_ID),
    );
    expect(rowOf("Johar Town").getByText("No vehicle")).toBeInTheDocument();
    expect(rowOf("Johar Town").getByText("Not registered as a driver")).toBeInTheDocument();
    expect(rowOf("Old route").queryByText(/Covered|No driver/)).not.toBeInTheDocument();
  });

  it("warns of a vehicle's expired papers beside the cover", async () => {
    fetchPage.mockResolvedValue(
      numberedPage([
        routeRecord({ warnings: ["vehicle_insurance_expired", "vehicle_fitness_expired"] }),
        routeRecord({
          id: "r2",
          name: "Johar Town",
          uncovered_reasons: ["no_driver"],
          warnings: ["vehicle_fitness_expired"],
        }),
        routeRecord({ id: "r3", name: "Canal Road" }),
      ]),
    );
    await renderRoutes();
    await screen.findByText("Gulberg");

    expect(rowOf("Gulberg").getByText("Covered")).toBeInTheDocument();
    expect(rowOf("Gulberg").getByText("Vehicle insurance expired")).toBeInTheDocument();
    expect(rowOf("Gulberg").getByText("Vehicle fitness certificate expired")).toBeInTheDocument();
    expect(rowOf("Johar Town").getByText("No driver")).toBeInTheDocument();
    expect(
      rowOf("Johar Town").getByText("Vehicle fitness certificate expired"),
    ).toBeInTheDocument();
    expect(rowOf("Johar Town").queryByText("Covered")).not.toBeInTheDocument();
    expect(rowOf("Canal Road").getByText("Covered")).toBeInTheDocument();
    expect(rowOf("Canal Road").queryByText(/expired/)).not.toBeInTheDocument();
  });

  it("gives a crew member no write control", async () => {
    stubTransport("/transport/routes", "transport.route.view");
    fetchPage.mockResolvedValue(numberedPage([routeRecord()]));
    await renderRoutes();
    await screen.findByText("Gulberg");

    expect(
      screen.queryByRole("button", { name: /Add route|Edit Gulberg|Delete Gulberg/ }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["a crew member with no route", ["transport.route.view"] as const, "You have no route"],
    [
      "a manager with none recorded",
      ["transport.route.view", "transport.route.update"] as const,
      "No routes yet",
    ],
  ])("tells %s what the empty list means", async (_case, keys, message) => {
    stubTransport("/transport/routes", ...keys);
    fetchPage.mockResolvedValue(numberedPage([]));
    await renderRoutes();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  // A filter left out of the query key would show the previous filter's rows (L149).
  it.each([
    ["Status", "Inactive", "status", { status: "inactive" }],
    ["Shift", "Afternoon", "shift", { shift: "afternoon" }],
    ["Campus", "Main campus", "campus", { campusId: CAMPUS_ID }],
  ])("reads the routes again for the %s filter", async (label, option, param, sent) => {
    const user = await renderRoutes();
    await screen.findByText("Gulberg");

    await pick(user, label, option);

    await waitFor(() => {
      expect(lastArg(fetchPage)).toEqual(expect.objectContaining(sent));
    });
    expect(urlParam(param)).toBeTruthy();
  });

  it("adds a route, with a blank code as an empty string and a blank fee as null", async () => {
    createRoute.mockResolvedValue(routeRecord());
    const user = await renderRoutes();
    await user.click(screen.getByRole("button", { name: "Add route" }));
    const dialog = await screen.findByRole("dialog", { name: "Add route" });

    await user.type(within(dialog).getByLabelText("Route name"), "Gulberg");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createRoute).toHaveBeenCalledWith({
        name: "Gulberg",
        code: "",
        campus_id: null,
        shift: "both",
        default_fee_amount: null,
        status: "active",
      });
    });
  });

  it.each([
    ["a shared route's 403", forbidden(SHARED_RECORD_REFUSAL), SHARED_RECORD_REFUSAL],
    [
      "a duplicate name's 409",
      conflict("Another route already has this name."),
      "Another route already has this name.",
    ],
    ["a route moved out of reach", notFound(), NOT_FOUND],
  ])("keeps the form open and explains %s", async (_case, error, message) => {
    updateRoute.mockRejectedValue(error);
    const user = await renderRoutes();
    await user.click(await screen.findByRole("button", { name: "Edit Gulberg" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit route" });

    await user.type(within(dialog).getByLabelText("Route name"), " East");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText(message)).toBeInTheDocument();
  });

  it("sends only the field that was edited, and nothing until one is", async () => {
    updateRoute.mockResolvedValue(routeRecord());
    const user = await renderRoutes();
    await user.click(await screen.findByRole("button", { name: "Edit Gulberg" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit route" });
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    await user.type(within(dialog).getByLabelText("Route name"), " East");
    await user.click(save);

    await waitFor(() => {
      expect(updateRoute).toHaveBeenCalledWith(ROUTE_ID, { name: "Gulberg East" });
    });
  });

  it("offers the active campuses and the route's own, though that one is inactive", async () => {
    stubInactiveCampuses();
    const user = await renderRoutes();
    await user.click(await screen.findByRole("button", { name: "Edit Gulberg" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit route" });
    const campus = within(dialog).getByRole("combobox", { name: "Campus" });
    await waitFor(() => {
      expect(campus).toHaveTextContent("Main campus");
    });

    await user.click(campus);

    expect(await screen.findByRole("option", { name: "North campus" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Main campus" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Closed campus" })).not.toBeInTheDocument();
  });

  it("says in the route form when the campuses cannot be loaded", async () => {
    mocked(Services.dashboard.fetchCampuses).mockRejectedValue(new Error("down"));
    const user = await renderRoutes();
    await user.click(await screen.findByRole("button", { name: "Edit Gulberg" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit route" });

    expect(await within(dialog).findByText("The campuses couldn't be loaded.")).toBeInTheDocument();
  });

  it("deletes a route only after a confirm, and explains a refusal there", async () => {
    deleteRoute
      .mockRejectedValueOnce(forbidden(SHARED_RECORD_REFUSAL))
      .mockResolvedValue(undefined);
    const user = await renderRoutes();
    await user.click(await screen.findByRole("button", { name: "Delete Gulberg" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete Gulberg?" });
    expect(deleteRoute).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Delete" }));
    expect(await within(confirm).findByText(SHARED_RECORD_REFUSAL)).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(deleteRoute).toHaveBeenLastCalledWith(ROUTE_ID);
  });
});
