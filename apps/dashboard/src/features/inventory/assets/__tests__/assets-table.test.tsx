import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PermissionKey } from "@schoolhub/types";

import { Services, type AssetCategoryRecord } from "@/services";
import {
  ASSET_ID,
  assetRecord,
  CAMPUS_ID,
  onePage,
  OTHER_ASSET_ID,
  ROOM_ID,
  STAFF_ID,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  SUPPLIER_ID,
  supplierRecord,
} from "@/services/modules/inventory/suppliers/__tests__/suppliers-fixtures";
import {
  categoryRecord,
  FURNITURE_ID,
} from "@/services/modules/inventory/asset-categories/__tests__/asset-categories-fixtures";
import { deferred } from "@/services/modules/promotions/__tests__/promotions-fixtures";
import { lastArg, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { AssetsTable } from "../assets-table";
import { AssetsToolbar } from "../assets-toolbar";
import { CAMPUSES, MANAGER, refusal, stubAssetReads, VIEWER } from "./assets-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ inventoryServicesMock: () => unknown }>(
      "@/features/inventory/__tests__/inventory-services-mock",
    )
    .inventoryServicesMock(),
);

const assets = jest.mocked(Services.assets);

const TAG = "AST-2026-00001";
const OTHER_TAG = "AST-2026-00002";
const other = assetRecord({ id: OTHER_ASSET_ID, asset_tag: OTHER_TAG, status: "assigned" });

/** `stub` changes the reads before the first request goes out. */
function renderScreen(permissions: PermissionKey[] = MANAGER, stub?: () => void) {
  stubAssetReads(permissions);
  assets.fetchAssetPage.mockResolvedValue(onePage([assetRecord(), other]));
  stub?.();
  renderWithProviders(
    <>
      <AssetsToolbar />
      <AssetsTable />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

type User = ReturnType<typeof userEvent.setup>;
const box = (name: string) => screen.findByRole("checkbox", { name });

beforeEach(() => {
  jest.clearAllMocks();
  setUrl("/inventory/assets");
});

describe("asset register filters", () => {
  it("asks the API for the view the URL holds", async () => {
    setUrl(
      `/inventory/assets?status=assigned&campus=${CAMPUS_ID}&supplier=${SUPPLIER_ID}` +
        `&room=${ROOM_ID}&needs_details=true&sort=-name&search=dell`,
    );
    renderScreen();

    expect(await screen.findByRole("link", { name: TAG })).toHaveAttribute(
      "href",
      `/inventory/assets/${ASSET_ID}`,
    );
    expect(lastArg(assets.fetchAssetPage)).toEqual(
      expect.objectContaining({
        status: "assigned",
        campusId: CAMPUS_ID,
        supplierId: SUPPLIER_ID,
        roomId: ROOM_ID,
        needsDetails: true,
        ordering: "-name",
        search: "dell",
      }),
    );
  });

  it("filters are kept in the URL", async () => {
    const user = renderScreen();
    await screen.findByRole("combobox", { name: "Supplier" });
    await screen.findByRole("combobox", { name: "Campus" });

    await pick(user, "Status", "In store");
    await pick(user, "Supplier", "Paper World");
    await pick(user, "Campus", "Main Campus");
    await user.click(await box("Needs details"));

    expect(urlParam("status")).toBe("in_store");
    expect(urlParam("supplier")).toBe(SUPPLIER_ID);
    expect(urlParam("campus")).toBe(CAMPUS_ID);
    expect(urlParam("needs_details")).toBe("true");
    await waitFor(() => {
      expect(lastArg(assets.fetchAssetPage)).toEqual(
        expect.objectContaining({
          status: "in_store",
          supplierId: SUPPLIER_ID,
          campusId: CAMPUS_ID,
          needsDetails: true,
        }),
      );
    });
  });

  it("filters by one holder: a room replaces a staff member, and leaves with its campus", async () => {
    setUrl(`/inventory/assets?campus=${CAMPUS_ID}`);
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Held by staff member" }));
    await user.click(await screen.findByRole("button", { name: /Ayesha Khan/ }));
    expect(urlParam("staff")).toBe(STAFF_ID);

    await screen.findByRole("combobox", { name: "Held by room" });
    await pick(user, "Held by room", "LAB-1 · Computer Lab");
    expect(urlParam("staff")).toBeNull();
    expect(urlParam("room")).toBe(ROOM_ID);

    await pick(user, "Campus", "City Campus");
    expect(urlParam("room")).toBeNull();
  });

  it("shows a room filter that came without its campus, and lets it be cleared", async () => {
    setUrl(`/inventory/assets?room=${ROOM_ID}`);
    const user = renderScreen();
    const room = await screen.findByRole("combobox", { name: "Held by room" });
    expect(room).toHaveTextContent("Unavailable");

    await pick(user, "Held by room", "All rooms");
    expect(urlParam("room")).toBeNull();
    expect(room).toBeDisabled();
  });

  it("says which filters list only part of the school's records", async () => {
    renderScreen(MANAGER, () => {
      jest.mocked(Services.suppliers.fetchAllSuppliers).mockResolvedValue({
        items: [supplierRecord()],
        isTruncated: true,
      });
      jest.mocked(Services.assetCategories.fetchAssetCategories).mockResolvedValue({
        items: [categoryRecord()],
        isTruncated: true,
      });
    });

    expect(await screen.findByText("Only the first 1 suppliers are listed.")).toBeInTheDocument();
    expect(await screen.findByText("Only the first 1 categories are listed.")).toBeInTheDocument();
  });

  it("explains a filter the viewer cannot use in place of the picker", async () => {
    renderScreen(VIEWER);

    expect(await screen.findByText("You do not have access to suppliers.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Supplier" })).not.toBeInTheDocument();
    expect(jest.mocked(Services.suppliers.fetchAllSuppliers)).not.toHaveBeenCalled();
  });

  it("offers a retry when the list fails to load", async () => {
    const user = renderScreen();
    await screen.findByText(TAG);
    assets.fetchAssetPage.mockRejectedValueOnce(new Error("offline"));
    await pick(user, "Status", "Lost");

    expect(await screen.findByText("The assets could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText(TAG)).toBeInTheDocument();
  });

  // One screen stands for every list on `PagedGridCard`, which keeps the last rows while it loads.
  it.each([
    ["filter", (user: User) => pick(user, "Status", "Lost")],
    ["page", (user: User) => user.click(screen.getByRole("button", { name: "Next page" }))],
  ])("leaves no old row on screen when another %s fails to load", async (_name, change) => {
    const user = renderScreen(MANAGER, () => {
      assets.fetchAssetPage.mockResolvedValue({
        items: [assetRecord()],
        pagination: { page: 1, page_size: 10, total_count: 30, total_pages: 3 },
      });
    });
    await screen.findByText(TAG);
    assets.fetchAssetPage.mockRejectedValue(new Error("offline"));
    await change(user);

    expect(await screen.findByText("The assets could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText(TAG)).not.toBeInTheDocument();
  });

  it("tells an empty register from a filter with no match", async () => {
    const user = renderScreen(MANAGER, () => {
      assets.fetchAssetPage.mockResolvedValue(onePage([]));
    });

    expect(await screen.findByText("No assets yet")).toBeInTheDocument();
    await pick(user, "Status", "Lost");

    expect(await screen.findByText("No matching assets")).toBeInTheDocument();
    expect(screen.queryByText("No assets yet")).not.toBeInTheDocument();
  });
});

describe("asset register actions", () => {
  it("shows a viewer no action and nothing to tick", async () => {
    renderScreen(VIEWER);

    expect(await screen.findByText(TAG)).toBeInTheDocument();
    expect(await screen.findByText(USER_LOADED)).toBeInTheDocument();
    for (const name of ["New asset", "Import", `Edit ${TAG}`, `Assign ${TAG}`]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole("checkbox", { name: `Select ${TAG}` })).not.toBeInTheDocument();
  });

  it("offers to assign only what is in store", async () => {
    renderScreen();

    expect(await screen.findByRole("button", { name: `Assign ${TAG}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Edit ${OTHER_TAG}` })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: `Assign ${OTHER_TAG}` })).not.toBeInTheDocument();
  });

  it("keeps a tick and its focus when the campus and category names arrive later", async () => {
    const campuses = deferred<typeof CAMPUSES>();
    const categories = deferred<{ items: AssetCategoryRecord[]; isTruncated: boolean }>();
    const user = renderScreen(MANAGER, () => {
      assets.fetchAssetPage.mockResolvedValue(
        onePage([assetRecord({ asset_category_id: FURNITURE_ID })]),
      );
      jest.mocked(Services.dashboard.fetchCampuses).mockReturnValue(campuses.promise);
      jest
        .mocked(Services.assetCategories.fetchAssetCategories)
        .mockReturnValue(categories.promise);
    });
    const checkbox = await box(`Select ${TAG}`);
    const row = within(screen.getByRole("row", { name: new RegExp(TAG) }));
    await user.click(checkbox);
    expect(checkbox).toHaveFocus();
    expect(row.queryByText("Main Campus")).not.toBeInTheDocument();

    campuses.resolve(CAMPUSES);
    expect(await row.findByText("Main Campus")).toBeInTheDocument();
    expect(row.getByRole("checkbox")).toBe(checkbox);

    categories.resolve({ items: [categoryRecord()], isTruncated: false });
    expect(await row.findByText("Furniture")).toBeInTheDocument();
    expect(row.getByRole("checkbox")).toBe(checkbox);
    expect(checkbox).toBeChecked();
    expect(checkbox).toHaveFocus();
    expect(screen.getByText("1 asset selected")).toBeInTheDocument();
  });

  it("keeps the ticked assets across a sort and clears them on a new filter", async () => {
    const user = renderScreen();
    await user.click(await box(`Select ${TAG}`));
    expect(screen.getByText("1 asset selected")).toBeInTheDocument();

    // The title both sorts and opens the column menu, which hides the page until it closes.
    await user.click(screen.getByRole("button", { name: "Status" }));
    await waitFor(() => {
      expect(lastArg(assets.fetchAssetPage)).toEqual(
        expect.objectContaining({ ordering: "status" }),
      );
    });
    await user.keyboard("{Escape}");
    expect(screen.getByText("1 asset selected")).toBeInTheDocument();

    await screen.findByRole("combobox", { name: "Campus" });
    await pick(user, "Campus", "Main Campus");
    await waitFor(() => {
      expect(screen.queryByText("1 asset selected")).not.toBeInTheDocument();
    });
  });

  it("keeps the ticked assets of another page and sends them all", async () => {
    const user = renderScreen(MANAGER, () => {
      assets.fetchAssetPage.mockImplementation((query) =>
        Promise.resolve({
          items: [query?.page === 2 ? other : assetRecord()],
          pagination: { page: query?.page ?? 1, page_size: 10, total_count: 11, total_pages: 2 },
        }),
      );
    });
    assets.triggerLabelPrint.mockReturnValue(new Promise(() => undefined));
    await user.click(await box(`Select ${TAG}`));
    await user.click(await screen.findByRole("button", { name: "Next page" }));
    await user.click(await box(`Select ${OTHER_TAG}`));

    await user.click(screen.getByRole("button", { name: "Print labels (2)" }));

    expect(assets.triggerLabelPrint).toHaveBeenCalledWith([ASSET_ID, OTHER_ASSET_ID]);
  });

  it("names the refused asset by its tag and keeps the selection when a bulk assignment fails", async () => {
    const issue = `${OTHER_TAG} is assigned. Only an asset in store is assigned.`;
    const user = renderScreen();
    assets.bulkAssignAssets.mockRejectedValue(refusal("asset_ids", issue));
    await user.click(await box("Select every asset on this page"));
    await user.click(screen.getByRole("button", { name: "Assign (2)" }));
    await user.click(await screen.findByRole("button", { name: "Choose a staff member" }));
    await user.click(await screen.findByRole("button", { name: /Ayesha Khan/ }));
    await user.click(screen.getByRole("button", { name: "Assign" }));

    expect(await screen.findByText(issue)).toBeInTheDocument();
    expect(assets.bulkAssignAssets).toHaveBeenCalledWith(
      [ASSET_ID, OTHER_ASSET_ID],
      expect.objectContaining({ staff_id: STAFF_ID }),
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("2 assets selected")).toBeInTheDocument();
  });

  it("clears the selection once a bulk assignment is made", async () => {
    const user = renderScreen();
    assets.bulkAssignAssets.mockResolvedValue(undefined);
    await user.click(await box(`Select ${TAG}`));
    await user.click(screen.getByRole("button", { name: "Assign (1)" }));
    await user.click(await screen.findByRole("button", { name: "Choose a staff member" }));
    await user.click(await screen.findByRole("button", { name: /Ayesha Khan/ }));
    await user.click(screen.getByRole("button", { name: "Assign" }));

    await waitFor(() => {
      expect(screen.queryByText("1 asset selected")).not.toBeInTheDocument();
    });
  });
});
