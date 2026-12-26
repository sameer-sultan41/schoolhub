import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { stubAssetReads } from "@/features/inventory/assets/__tests__/assets-support";
import { Services } from "@/services";
import { CAMPUS_ID } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  maintenanceInsight,
  reorderInsight,
} from "@/services/modules/inventory/inventory-insights/__tests__/inventory-insights-fixtures";
import { lastArg, numberedPage, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { InsightsHome } from "../insights-home";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ inventoryServicesMock: () => unknown }>(
      "@/features/inventory/__tests__/inventory-services-mock",
    )
    .inventoryServicesMock(),
);

const insights = jest.mocked(Services.inventoryInsights);
const VIEWER: PermissionKey[] = [
  "inventory.insight.view",
  "inventory.asset.view",
  "school.campus.view",
];

const REORDER = "Stock to reorder";
const MAINTENANCE = "Assets to consider replacing";

/** The 403 the API answers with while the insight's `ai.*` flag is off. */
const flagOff = () =>
  new ApiError({
    code: "module_disabled",
    message: "This insight is not enabled for your school.",
    status: 403,
    url: "/inventory/insights",
  });

async function renderInsights(permissions = VIEWER, url = "/inventory/insights") {
  setUrl(url);
  stubAssetReads(permissions);
  renderWithProviders(
    <>
      <UserLoaded />
      <InsightsHome />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return userEvent.setup();
}

const panel = (name: string) => within(screen.getByRole("region", { name }));
const cellsOf = async (name: string) => {
  const table = await screen.findByRole("table", { name });
  return within(table)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
};

beforeEach(() => {
  jest.clearAllMocks();
  insights.fetchReorderInsights.mockResolvedValue(numberedPage([reorderInsight()]));
  insights.fetchMaintenanceInsights.mockResolvedValue(numberedPage([maintenanceInsight()]));
});

describe("inventory insights", () => {
  it("insight rows show the figures behind them", async () => {
    await renderInsights();

    expect(await cellsOf(REORDER)).toEqual([
      "A4 paperPAPER-A4",
      "Main Campus",
      "24 ream",
      "20",
      "10",
      "180",
      "2 (over 90 days)",
      "12",
      "46 ream",
    ]);
    expect(await cellsOf(MAINTENANCE)).toEqual([
      "AST-0007Projector",
      "Main Campus",
      "Repaired oftenRepairs cost over half of its price",
      "4",
      "50,400.00",
      "100,000.00",
      "50.4%",
    ]);
  });

  it("says on each list that it only advises, and how it is worked out", async () => {
    await renderInsights();

    expect(panel(REORDER).getByText("Advisory")).toBeInTheDocument();
    expect(panel(REORDER).getByText(/over the last 90 days.*30 days of use/)).toBeInTheDocument();
    expect(panel(MAINTENANCE).getByText("Advisory")).toBeInTheDocument();
    expect(panel(MAINTENANCE).getByText(/3 or more completed repairs/)).toBeInTheDocument();
  });

  it("shows how many days a newer item's daily use is worked out over", async () => {
    // 90 used in 45 days is 2 a day, not 1.
    insights.fetchReorderInsights.mockResolvedValue(
      numberedPage([reorderInsight({ net_use: "90.00", history_days: 45 })]),
    );
    await renderInsights();

    expect((await cellsOf(REORDER)).slice(5, 7)).toEqual(["90", "2 (over 45 days)"]);
    expect(
      panel(REORDER).getByText(/or since the item's first movement if that is shorter/),
    ).toBeInTheDocument();
  });

  it("says in words when an item's history is too short, or it is not being used", async () => {
    const none = { average_daily_use: null, days_until_empty: null, suggested_quantity: null };
    insights.fetchReorderInsights.mockResolvedValue(
      numberedPage([
        reorderInsight({ ...none, insufficient_history: true, history_days: 12, net_use: "5.00" }),
        reorderInsight({
          stock_item_id: "11111111-2222-4333-8444-555555555555",
          net_use: "0.00",
          average_daily_use: "0.0000",
          days_until_empty: null,
          suggested_quantity: 0,
        }),
      ]),
    );
    await renderInsights();

    const cells = await cellsOf(REORDER);
    // Used per day, days left, suggested order.
    expect(cells.slice(6, 9)).toEqual(["—", "Not enough history (12 days)", "—"]);
    expect(cells.slice(15, 18)).toEqual(["0 (over 90 days)", "No recent use", "0 ream"]);
  });

  it("shows no cost share for an asset with no purchase cost", async () => {
    insights.fetchMaintenanceInsights.mockResolvedValue(
      numberedPage([
        maintenanceInsight({
          matched_rules: ["repair_count"],
          purchase_cost: null,
          repair_cost_ratio: null,
        }),
      ]),
    );
    await renderInsights();

    const cells = await cellsOf(MAINTENANCE);
    expect(cells[2]).toBe("Repaired often");
    expect(cells.slice(-2)).toEqual(["—", "—"]);
  });

  it("links an asset to its page only for a viewer who may open it", async () => {
    await renderInsights();
    expect(await screen.findByRole("link", { name: "AST-0007" })).toHaveAttribute(
      "href",
      `/inventory/assets/${maintenanceInsight().asset_id}`,
    );
  });

  it("names the asset without a link for a viewer who may not open it", async () => {
    await renderInsights(["inventory.insight.view", "school.campus.view"]);
    expect(await screen.findByText("AST-0007")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "AST-0007" })).not.toBeInTheDocument();
  });

  it.each([
    ["links a stock item to its page for a viewer who may open it", true],
    ["names the stock item without a link for a viewer who may not open it", false],
  ])("%s", async (_what, canOpen) => {
    await renderInsights(canOpen ? [...VIEWER, "inventory.stock-item.view"] : VIEWER);

    expect(await screen.findByText("A4 paper")).toBeInTheDocument();
    const links = screen.queryAllByRole("link", { name: "A4 paper" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual(
      canOpen ? [`/inventory/stock/${reorderInsight().stock_item_id}`] : [],
    );
  });

  it("insights section is hidden when its flag is off", async () => {
    insights.fetchReorderInsights.mockRejectedValue(flagOff());
    await renderInsights();

    await waitFor(() => {
      expect(screen.queryByRole("region", { name: REORDER })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("table", { name: MAINTENANCE })).toBeInTheDocument();
    expect(screen.queryByText("Insights are turned off")).not.toBeInTheDocument();
  });

  it("hides the maintenance list alone when only its flag is off", async () => {
    insights.fetchMaintenanceInsights.mockRejectedValue(flagOff());
    await renderInsights();

    await waitFor(() => {
      expect(screen.queryByRole("region", { name: MAINTENANCE })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("table", { name: REORDER })).toBeInTheDocument();
  });

  it("keeps a hidden list hidden while another campus loads, and shows it once it is served", async () => {
    insights.fetchReorderInsights.mockRejectedValueOnce(flagOff());
    let serve: () => void = () => undefined;
    insights.fetchReorderInsights.mockReturnValueOnce(
      new Promise((resolve) => {
        serve = () => {
          resolve(numberedPage([reorderInsight()]));
        };
      }),
    );
    const user = await renderInsights();
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: REORDER })).not.toBeInTheDocument();
    });

    await pick(user, "Campus", "Main Campus");
    await waitFor(() => {
      expect(lastArg(insights.fetchReorderInsights)).toMatchObject({ campusId: CAMPUS_ID });
    });
    expect(screen.queryByRole("region", { name: REORDER })).not.toBeInTheDocument();
    serve();
    expect(await screen.findByRole("table", { name: REORDER })).toBeInTheDocument();
  });

  it("says insights are turned off when both flags are off", async () => {
    insights.fetchReorderInsights.mockRejectedValue(flagOff());
    insights.fetchMaintenanceInsights.mockRejectedValue(flagOff());
    await renderInsights();

    expect(await screen.findByText("Insights are turned off")).toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("shows a failed list as an error, and reads it again on Try again", async () => {
    insights.fetchReorderInsights.mockRejectedValueOnce(new Error("boom"));
    const user = await renderInsights();

    expect(await screen.findByText("The insight could not be loaded.")).toBeInTheDocument();
    await user.click(panel(REORDER).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table", { name: REORDER })).toBeInTheDocument();
  });

  it("says when a list has nothing in it", async () => {
    insights.fetchReorderInsights.mockResolvedValue(numberedPage([]));
    insights.fetchMaintenanceInsights.mockResolvedValue(numberedPage([]));
    await renderInsights();

    expect(await screen.findByText("There are no active stock items here.")).toBeInTheDocument();
    expect(await screen.findByText("No asset matches these rules.")).toBeInTheDocument();
  });

  it("pages each list on its own, and starts both again for another campus", async () => {
    insights.fetchReorderInsights.mockImplementation(({ page } = {}) =>
      Promise.resolve(numberedPage([reorderInsight()], { page, totalPages: 3 })),
    );
    insights.fetchMaintenanceInsights.mockImplementation(({ page } = {}) =>
      Promise.resolve(numberedPage([maintenanceInsight()], { page, totalPages: 3 })),
    );
    const user = await renderInsights();
    await screen.findByRole("table", { name: REORDER });
    await screen.findByRole("table", { name: MAINTENANCE });

    await user.click(panel(REORDER).getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(lastArg(insights.fetchReorderInsights)).toMatchObject({ page: 2, campusId: "" });
    });
    expect(lastArg(insights.fetchMaintenanceInsights)).toMatchObject({ page: 1 });
    await user.click(panel(MAINTENANCE).getByRole("button", { name: "Next" }));
    await waitFor(() => {
      expect(lastArg(insights.fetchMaintenanceInsights)).toMatchObject({ page: 2 });
    });

    await pick(user, "Campus", "Main Campus");
    const firstPage = { page: 1, pageSize: 10, campusId: CAMPUS_ID };
    await waitFor(() => {
      expect(lastArg(insights.fetchReorderInsights)).toEqual(firstPage);
      expect(lastArg(insights.fetchMaintenanceInsights)).toEqual(firstPage);
    });
    expect(urlParam("campus")).toBe(CAMPUS_ID);
  });

  it("says when the viewer may not read the campuses", async () => {
    await renderInsights(["inventory.insight.view"], `/inventory/insights?campus=${CAMPUS_ID}`);

    expect(await screen.findByText("You do not have access to campuses.")).toBeInTheDocument();
    expect(lastArg(insights.fetchReorderInsights)).toMatchObject({ campusId: CAMPUS_ID });
  });
});
