import { screen, within } from "@testing-library/react";

import { Services, type PortalRide } from "@/services";
import {
  AYESHA_ID,
  BILAL_ID,
  portalChild,
  portalDashboard,
  portalRide,
} from "@/test-fixtures/portal";
import { renderWithProviders } from "@/test-utils";

import { PortalTransport } from "../portal-transport";

const mockUseParams = jest.fn();

jest.mock("next/navigation", () => ({
  useParams: () => mockUseParams() as unknown,
}));

jest.mock("@/services", () => ({
  Services: { parentPortal: { fetchPortalDashboard: jest.fn() } },
}));

const mockFetchDashboard = Services.parentPortal.fetchPortalDashboard as jest.MockedFunction<
  typeof Services.parentPortal.fetchPortalDashboard
>;

function show(...rides: PortalRide[]) {
  mockFetchDashboard.mockResolvedValue(
    portalDashboard({
      children: [
        portalChild(AYESHA_ID, "Ayesha", "Khan", { transport: { rides } }),
        portalChild(BILAL_ID, "Bilal", "Khan", {
          transport: { rides: [portalRide({ route_name: "Johar Town" })] },
        }),
      ],
    }),
  );
  renderWithProviders(<PortalTransport />);
}

const rideCard = (route: string) => screen.findByRole("listitem", { name: route });

/** The value beside a label in a ride's details. */
function detail(card: HTMLElement, label: string) {
  return within(card).getByText(label, { exact: true }).nextElementSibling;
}

describe("PortalTransport", () => {
  beforeEach(() => {
    mockFetchDashboard.mockReset();
    mockUseParams.mockReturnValue({ studentId: AYESHA_ID });
  });

  it("shows the selected child's ride and no other child's", async () => {
    show(portalRide());

    const card = await rideCard("Gulberg");

    expect(within(card).getByText("Riding")).toBeInTheDocument();
    expect(detail(card, "Pickup")).toHaveTextContent("Main Market, 07:10");
    expect(detail(card, "Drop")).toHaveTextContent("Main Market, 14:20");
    expect(detail(card, "Vehicle")).toHaveTextContent("LEA 1234");
    expect(detail(card, "Usual driver")).toHaveTextContent("Imran Butt");
    expect(detail(card, "Monthly fee")).toHaveTextContent("3,500.00");
    expect(detail(card, "Last day")).toHaveTextContent("End of the academic session");
    expect(screen.queryByText("Johar Town")).not.toBeInTheDocument();
  });

  it("says when a ride starts later or ends", async () => {
    show(
      portalRide({ state: "ending", end_date: "2026-11-20" }),
      portalRide({
        id: "next",
        state: "upcoming",
        route_name: "Model Town",
        start_date: "2026-11-21",
      }),
    );

    const ending = await rideCard("Gulberg");
    expect(within(ending).getByText("Ending")).toBeInTheDocument();
    expect(detail(ending, "Last day")).toHaveTextContent("November 20th, 2026");
    const next = await rideCard("Model Town");
    expect(within(next).getByText("Starts later")).toBeInTheDocument();
    expect(detail(next, "First day")).toHaveTextContent("November 21st, 2026");
  });

  it("says a request is not a seat yet, without a vehicle or driver", async () => {
    show(
      portalRide({
        state: "pending",
        vehicle_registration_no: null,
        driver_name: null,
        start_date: "2026-11-18",
      }),
    );

    const card = await rideCard("Gulberg");

    expect(within(card).getByText("Waiting for approval")).toBeInTheDocument();
    expect(
      within(card).getByText(
        "The school hasn't approved this request yet. The ride can't start before it does.",
      ),
    ).toBeInTheDocument();
    expect(detail(card, "First day asked for")).toHaveTextContent("November 18th, 2026");
    for (const label of ["Vehicle", "Usual driver", "First day", "Last day"]) {
      expect(within(card).queryByText(label, { exact: true })).not.toBeInTheDocument();
    }
  });

  it("says the current ride stays as it is while a change waits", async () => {
    show(
      portalRide(),
      portalRide({
        id: "asked",
        state: "pending",
        route_name: "Model Town",
        replaces_current: true,
      }),
    );

    const card = await rideCard("Model Town");

    expect(
      within(card).getByText(
        "The school hasn't approved this change yet. Until it is approved, the current ride stays as it is.",
      ),
    ).toBeInTheDocument();
    expect(await rideCard("Gulberg")).toHaveTextContent("Riding");
  });

  it("never shows a missing vehicle, driver, time or fee as a value", async () => {
    show(
      portalRide({
        vehicle_registration_no: null,
        driver_name: null,
        pickup_time: null,
        monthly_fee: null,
      }),
    );

    const card = await rideCard("Gulberg");

    expect(detail(card, "Vehicle")).toHaveTextContent("Not confirmed. Ask the school office.");
    expect(detail(card, "Usual driver")).toHaveTextContent("Not confirmed. Ask the school office.");
    expect(detail(card, "Pickup")).toHaveTextContent("Main Market, time not set");
    expect(detail(card, "Monthly fee")).toHaveTextContent("Not set. Ask the school office.");
  });

  it("says a switched-off route is not running, not that the child rides", async () => {
    show(portalRide({ route_running: false, vehicle_registration_no: null, driver_name: null }));

    const card = await rideCard("Gulberg");

    expect(
      within(card).getByText("This route is not running. Ask the school office."),
    ).toBeInTheDocument();
    for (const text of ["Riding", "Vehicle", "Usual driver"]) {
      expect(within(card).queryByText(text, { exact: true })).not.toBeInTheDocument();
    }
  });

  it("calls a zero fee free of charge", async () => {
    show(portalRide({ monthly_fee: "0.00" }));

    expect(detail(await rideCard("Gulberg"), "Monthly fee")).toHaveTextContent("No charge");
  });

  it.each([
    ["morning", "Pickup", "Drop"],
    ["afternoon", "Drop", "Pickup"],
  ] as const)("shows only the trip a %s route makes", async (shift, shown, hidden) => {
    show(portalRide({ route_shift: shift }));

    const card = await rideCard("Gulberg");

    expect(detail(card, shown)).toHaveTextContent("Main Market");
    expect(within(card).queryByText(hidden, { exact: true })).not.toBeInTheDocument();
  });

  it("says so when the child has no ride", async () => {
    show();

    expect(await screen.findByText("No school transport")).toBeInTheDocument();
    // A student reads this about their own record, so it names no child.
    expect(
      screen.getByText("There is no ride on a school route. Ask the school office to arrange one."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("says transport is not available when the module is off", async () => {
    mockFetchDashboard.mockResolvedValue(
      portalDashboard({
        children: [portalChild(AYESHA_ID, "Ayesha", "Khan", { transport: null })],
      }),
    );
    renderWithProviders(<PortalTransport />);

    expect(await screen.findByText("Transport isn't available")).toBeInTheDocument();
    expect(screen.queryByText("No school transport")).not.toBeInTheDocument();
  });

  it("says a child who is not the viewer's was not found", async () => {
    mockUseParams.mockReturnValue({ studentId: "ffffffff-ffff-4fff-8fff-ffffffffffff" });
    show(portalRide());

    expect(await screen.findByText("Child not found")).toBeInTheDocument();
    expect(screen.queryByText("Gulberg")).not.toBeInTheDocument();
  });
});
