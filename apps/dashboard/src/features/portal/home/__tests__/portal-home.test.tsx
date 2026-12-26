import { screen } from "@testing-library/react";

import { Services } from "@/services";
import {
  AYESHA_ID,
  BILAL_ID,
  portalChild,
  portalDashboard,
  portalRide,
} from "@/test-fixtures/portal";
import { renderWithProviders } from "@/test-utils";

import { ChildOverview } from "../child-overview";
import { PortalHome } from "../portal-home";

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

describe("PortalHome", () => {
  beforeEach(() => {
    mockFetchDashboard.mockReset();
    mockUseParams.mockReturnValue({});
  });

  it("home omits null cards", async () => {
    mockFetchDashboard.mockResolvedValue(
      portalDashboard({
        children: [
          portalChild(AYESHA_ID, "Ayesha", "Khan", { fees: null, latest_result: null }),
          portalChild(BILAL_ID, "Bilal", "Khan", { attendance: null }),
        ],
      }),
    );

    renderWithProviders(<PortalHome />);

    expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
    expect(screen.getByText("Bilal Khan")).toBeInTheDocument();
    // Ayesha has no fees or result card, Bilal no attendance card: one of each remains.
    expect(screen.getAllByText("Attendance today")).toHaveLength(1);
    expect(screen.getAllByText("Fees outstanding")).toHaveLength(1);
    expect(screen.getAllByText("Latest result")).toHaveLength(1);
  });

  it("shows what is owed with two decimals, as the fees pages do", async () => {
    mockFetchDashboard.mockResolvedValue(
      portalDashboard({ children: [portalChild(AYESHA_ID, "Ayesha", "Khan")] }),
    );

    renderWithProviders(<PortalHome />);

    expect(await screen.findByRole("link", { name: /^Fees outstanding/ })).toHaveTextContent(
      "12,000.00",
    );
  });

  it("shows a ride only for a child who has one, with its state unless it is under way", async () => {
    mockFetchDashboard.mockResolvedValue(
      portalDashboard({
        children: [
          portalChild(AYESHA_ID, "Ayesha", "Khan"),
          portalChild(BILAL_ID, "Bilal", "Khan", { transport: { rides: [] } }),
          portalChild("carol", "Carol", "Khan", { transport: null }),
          portalChild("dania", "Dania", "Khan", {
            transport: { rides: [portalRide({ state: "pending", route_name: "Model Town" })] },
          }),
        ],
      }),
    );

    renderWithProviders(<PortalHome />);

    const tiles = await screen.findAllByRole("link", { name: /^Transport/ });
    expect(tiles.map((tile) => tile.getAttribute("href"))).toEqual([
      `/portal/${AYESHA_ID}/transport`,
      "/portal/dania/transport",
    ]);
    expect(tiles[0]).toHaveTextContent("Gulberg");
    expect(tiles[0]).toHaveTextContent("Main Market");
    expect(tiles[0]).not.toHaveTextContent("Riding");
    expect(tiles[1]).toHaveTextContent("Model Town");
    expect(tiles[1]).toHaveTextContent("Waiting for approval");
  });

  it.each([
    ["the drop stop of an afternoon route", { route_shift: "afternoon" }, "Park", "Main Market"],
    ["the pickup stop of a morning route", { route_shift: "morning" }, "Main Market", "Park"],
    ["the pickup stop of a route both ways", {}, "Main Market", "Park"],
    [
      "that the bus is not confirmed",
      { vehicle_registration_no: null },
      "Vehicle or driver not confirmed",
      "not running",
    ],
    [
      "that the driver is not confirmed",
      { driver_name: null },
      "Vehicle or driver not confirmed",
      "not running",
    ],
    [
      "nothing to confirm on a request",
      { state: "pending", vehicle_registration_no: null, driver_name: null },
      "Waiting for approval",
      "not confirmed",
    ],
    [
      "that a switched-off route is not running",
      { route_running: false, vehicle_registration_no: null, driver_name: null },
      "This route is not running. Ask the school office.",
      "not confirmed",
    ],
  ] as const)("shows %s on the transport tile", async (_case, overrides, shown, hidden) => {
    const ride = portalRide({ drop_stop_name: "Park", ...overrides });
    mockFetchDashboard.mockResolvedValue(
      portalDashboard({
        children: [portalChild(AYESHA_ID, "Ayesha", "Khan", { transport: { rides: [ride] } })],
      }),
    );

    renderWithProviders(<PortalHome />);

    const tile = await screen.findByRole("link", { name: /^Transport/ });
    expect(tile).toHaveTextContent(shown);
    expect(tile).not.toHaveTextContent(hidden);
  });

  it("says so when no child is linked", async () => {
    mockFetchDashboard.mockResolvedValue(portalDashboard({ children: [] }));

    renderWithProviders(<PortalHome />);

    expect(await screen.findByText("No children linked yet")).toBeInTheDocument();
  });

  it("shows the selected child's card on the overview", async () => {
    mockUseParams.mockReturnValue({ studentId: BILAL_ID });
    mockFetchDashboard.mockResolvedValue(portalDashboard());

    renderWithProviders(<ChildOverview />);

    expect(await screen.findByText("Bilal Khan")).toBeInTheDocument();
    expect(screen.queryByText("Ayesha Khan")).not.toBeInTheDocument();
  });

  it("says a segment that is not the viewer's child was not found", async () => {
    mockUseParams.mockReturnValue({ studentId: "ffffffff-ffff-4fff-8fff-ffffffffffff" });
    mockFetchDashboard.mockResolvedValue(portalDashboard());

    renderWithProviders(<ChildOverview />);

    expect(await screen.findByText("Child not found")).toBeInTheDocument();
  });
});
