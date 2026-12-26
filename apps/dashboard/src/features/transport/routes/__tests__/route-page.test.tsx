import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { Paths } from "@/config/paths";
import { Services, type RouteStopRecord } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { ROUTE_ID, routeRecord, routeStop } from "@/test-fixtures/transport";
import { refetchAll } from "@/test-utils";

import {
  forbidden,
  MODULE_OFF,
  moduleDisabled,
  NO_PERMISSION,
  NOT_FOUND,
  notFound,
  refusal,
  renderTransport,
  renderTransportWithClient,
  SHARED_RECORD_REFUSAL,
  stubTransport,
} from "../../__tests__/transport-test-support";
import { RoutePage } from "../route-page";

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

const fetchRoute = mocked(Services.transportRoutes.fetchRoute);
const fetchStops = mocked(Services.routeStops.fetchRouteStops);
const reorderStops = mocked(Services.routeStops.reorderRouteStops);
const createStop = mocked(Services.routeStops.createRouteStop);
const updateStop = mocked(Services.routeStops.updateRouteStop);
const deleteStop = mocked(Services.routeStops.deleteRouteStop);

const first = routeStop(1, "Main Market");
const second = routeStop(2, "Liberty");
const third = routeStop(3, "Firdous Market");

const URL_PATH = `${Paths.TRANSPORT_ROUTES}/${ROUTE_ID}`;

const renderPage = () => renderTransport(<RoutePage routeId={ROUTE_ID} />);

async function renderStops() {
  const user = await renderPage();
  await screen.findByRole("list", { name: "Route stops" });
  return user;
}

/** The stops in the order the page shows them. */
const shownOrder = () =>
  within(screen.getByRole("list", { name: "Route stops" }))
    .getAllByRole("listitem")
    .map((row) => row.getAttribute("aria-label"));

/** Blocked moves are `aria-disabled`, not `disabled`, so that they keep the keyboard focus. */
const moveButton = (name: string) => screen.getByRole("button", { name: `Move ${name}` });

describe("route page", () => {
  beforeEach(() => {
    stubTransport(URL_PATH, "transport.route.view", "transport.route.update");
    fetchRoute.mockResolvedValue(routeRecord());
    fetchStops.mockResolvedValue([first, second, third]);
  });

  it("shows it is loading", async () => {
    fetchRoute.mockReturnValue(new Promise(() => undefined));
    await renderPage();

    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });

  it.each([
    ["an outage", new Error("down"), "The route couldn't be loaded."],
    ["a missing permission", forbidden(), NO_PERMISSION],
    ["a switched-off module", moduleDisabled(), MODULE_OFF],
  ])("explains %s", async (_case, error, message) => {
    fetchRoute.mockRejectedValue(error);
    await renderPage();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("offers a way back from a route the viewer cannot reach", async () => {
    fetchRoute.mockRejectedValue(notFound());
    await renderPage();

    expect(await screen.findByText("Route not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to routes" })).toHaveAttribute(
      "href",
      Paths.TRANSPORT_ROUTES,
    );
  });

  it("shows the route, its cover and its stops to a crew member, with no write control", async () => {
    stubTransport(URL_PATH, "transport.route.view");
    fetchRoute.mockResolvedValue(routeRecord({ uncovered_reasons: ["driver_on_leave"] }));
    fetchStops.mockResolvedValue([first, second]);
    await renderStops();

    expect(screen.getByRole("heading", { level: 1, name: "Gulberg" })).toBeInTheDocument();
    expect(screen.getByText("Driver on leave")).toBeInTheDocument();
    expect(screen.getByText("12 of 40")).toBeInTheDocument();
    expect(shownOrder()).toEqual(["Main Market", "Liberty"]);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Riders PDF: Morning",
      "Riders PDF: Afternoon",
    ]);
  });

  it.each([
    ["on an active route", "active", 1],
    ["not on an inactive one", "inactive", 0],
  ] as const)("offers Report delay to a holder of its key, %s", async (_case, status, count) => {
    stubTransport(URL_PATH, "transport.route.view", "transport.trip-alert.create");
    fetchRoute.mockResolvedValue(routeRecord({ status }));
    await renderPage();

    await screen.findByRole("button", { name: "Riders PDF: Morning" });
    expect(screen.queryAllByRole("button", { name: "Report delay" })).toHaveLength(count);
  });

  it("says when the route has no stop, and when the stops fail", async () => {
    fetchStops.mockRejectedValueOnce(new Error("down")).mockResolvedValue([]);
    const user = await renderPage();

    expect(await screen.findByText("The stops couldn't be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText("No stops yet. Add the first one to start."),
    ).toBeInTheDocument();
  });

  it("keeps the stops on screen when reading them again fails", async () => {
    const { queryClient } = await renderTransportWithClient(<RoutePage routeId={ROUTE_ID} />);
    await screen.findByRole("list", { name: "Route stops" });
    fetchStops.mockClear();
    fetchStops.mockRejectedValue(new Error("down"));

    await refetchAll(queryClient);

    expect(fetchStops).toHaveBeenCalled();
    expect(shownOrder()).toEqual(["Main Market", "Liberty", "Firdous Market"]);
    expect(screen.queryByText("The stops couldn't be loaded.")).not.toBeInTheDocument();
  });

  it("sends only the stop's field that was edited, and nothing until one is", async () => {
    updateStop.mockResolvedValue(second);
    const user = await renderStops();
    await user.click(screen.getByRole("button", { name: "Edit Liberty" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit stop" });
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    await user.type(within(dialog).getByLabelText("Stop name"), " Gate");
    await user.click(save);

    await waitFor(() => {
      expect(updateStop).toHaveBeenCalledWith(ROUTE_ID, second.id, { name: "Liberty Gate" });
    });
  });

  it("moves a stop from the keyboard, sending every stop in the new order", async () => {
    reorderStops.mockResolvedValue([second, first, third]);
    const user = await renderStops();
    fetchStops.mockResolvedValue([second, first, third]);

    screen.getByRole("button", { name: "Move Main Market down" }).focus();
    await user.keyboard("{Enter}");

    expect(reorderStops).toHaveBeenCalledWith(ROUTE_ID, [second.id, first.id, third.id]);
    await waitFor(() => {
      expect(shownOrder()).toEqual(["Liberty", "Main Market", "Firdous Market"]);
    });
    expect(await screen.findByText("Order saved.")).toBeInTheDocument();
    await waitFor(() => {
      expect(moveButton("Main Market down")).toHaveAttribute("aria-disabled", "false");
    });
    expect(moveButton("Main Market down")).toHaveFocus();
    expect(moveButton("Liberty up")).toHaveAttribute("aria-disabled", "true");
    expect(moveButton("Firdous Market down")).toHaveAttribute("aria-disabled", "true");
  });

  it("shows the new order at once and holds every other change until it is saved", async () => {
    let settle: (stops: RouteStopRecord[]) => void = () => undefined;
    reorderStops.mockReturnValue(
      new Promise<RouteStopRecord[]>((resolve) => {
        settle = resolve;
      }),
    );
    const user = await renderStops();

    await user.click(screen.getByRole("button", { name: "Move Firdous Market up" }));

    await waitFor(() => {
      expect(shownOrder()).toEqual(["Main Market", "Firdous Market", "Liberty"]);
    });
    // `disabled` here would drop the focus in a browser.
    expect(moveButton("Firdous Market up")).toHaveFocus();
    expect(moveButton("Firdous Market up")).toBeEnabled();
    expect(moveButton("Firdous Market up")).toHaveAttribute("aria-disabled", "true");
    await user.click(moveButton("Main Market down"));
    expect(reorderStops).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Edit Liberty" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add stop" })).toBeDisabled();
    settle([first, third, second]);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add stop" })).toBeEnabled();
    });
  });

  it.each([
    [
      "a changed list",
      refusal("stop_ids", "List every stop of this route exactly once."),
      "List every stop of this route exactly once.",
    ],
    ["a shared route", forbidden(SHARED_RECORD_REFUSAL), SHARED_RECORD_REFUSAL],
    ["a route moved out of reach", notFound(), NOT_FOUND],
  ])("restores the order and explains a reorder refused for %s", async (_case, error, message) => {
    reorderStops.mockRejectedValue(error);
    const user = await renderStops();
    // The read after a failure never answers, so only the restore can bring the old order back.
    fetchStops.mockReturnValue(new Promise(() => undefined));

    await user.click(screen.getByRole("button", { name: "Move Main Market down" }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(shownOrder()).toEqual(["Main Market", "Liberty", "Firdous Market"]);
  });

  it("saves a stop with a time out of order, then flags it", async () => {
    const early = { ...second, pickup_time: "07:00:00", warnings: ["pickup_out_of_order"] };
    updateStop.mockResolvedValue(early as RouteStopRecord);
    const user = await renderStops();
    await user.click(screen.getByRole("button", { name: "Edit Liberty" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit stop" });
    fetchStops.mockResolvedValue([first, early as RouteStopRecord, third]);

    const pickup = within(dialog).getByLabelText("Pickup time");
    await user.clear(pickup);
    await user.type(pickup, "07:00");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Pickup time is earlier than the stop before"),
    ).toBeInTheDocument();
    expect(updateStop).toHaveBeenCalledWith(ROUTE_ID, second.id, { pickup_time: "07:00" });
    expect(toast.success).toHaveBeenCalledWith("Stop saved.");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("adds a stop, and shows a field's refusal under it", async () => {
    createStop
      .mockRejectedValueOnce(refusal("name", "This route already has a stop with this name."))
      .mockResolvedValue(routeStop(4, "Kalma Chowk"));
    const user = await renderStops();
    await user.click(screen.getByRole("button", { name: "Add stop" }));
    const dialog = await screen.findByRole("dialog", { name: "Add stop" });

    await user.type(within(dialog).getByLabelText("Stop name"), "Kalma Chowk");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(within(dialog).getByLabelText("Stop name")).toHaveAccessibleDescription(
        "This route already has a stop with this name.",
      );
    });
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(createStop).toHaveBeenLastCalledWith(ROUTE_ID, {
      name: "Kalma Chowk",
      pickup_time: null,
      drop_time: null,
      latitude: null,
      longitude: null,
      fee_amount: null,
    });
  });

  it("deletes a stop after a confirm, and explains a route that moved out of reach", async () => {
    deleteStop.mockRejectedValue(notFound());
    const user = await renderStops();
    await user.click(screen.getByRole("button", { name: "Delete Liberty" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete Liberty?" });

    await user.click(within(confirm).getByRole("button", { name: "Delete" }));

    expect(await within(confirm).findByText(NOT_FOUND)).toBeInTheDocument();
    expect(deleteStop).toHaveBeenCalledWith(ROUTE_ID, second.id);
  });
});
