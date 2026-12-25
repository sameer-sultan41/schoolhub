import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { PermissionKey } from "@schoolhub/types";

import { CAMPUSES } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockItemRecord } from "@/services";
import { categoryRecord } from "@/services/modules/inventory/asset-categories/__tests__/asset-categories-fixtures";
import { CAMPUS_ID, onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  OTHER_STOCK_ITEM_ID,
  STOCK_ITEM_ID,
  stockItemRecord,
} from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import { deferred } from "@/services/modules/promotions/__tests__/promotions-fixtures";
import { lastArg, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { StockTable } from "../stock-table";
import { StockToolbar } from "../stock-toolbar";
import { KEEPER, stubStockReads, VIEWER, without } from "./stock-support";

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

const stockItems = jest.mocked(Services.stockItems);
const CATEGORY_ID = "36d2c2e4-81f3-4014-b2dc-e3f40516273c";
const chalk = stockItemRecord({
  id: OTHER_STOCK_ITEM_ID,
  name: "Chalk",
  sku: "",
  storage_location: "",
  reorder_level: "10.00",
  current_quantity: "10.00",
  unit: "box",
  unit_cost: null,
});

/** `stub` changes the reads before the first request goes out. */
function renderScreen(permissions: PermissionKey[] = KEEPER, stub?: () => void) {
  stubStockReads(permissions);
  stockItems.fetchStockItemPage.mockResolvedValue(onePage([stockItemRecord(), chalk]));
  stub?.();
  renderWithProviders(
    <>
      <StockToolbar />
      <StockTable />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  jest.clearAllMocks();
  setUrl("/inventory/stock");
});

describe("stock list", () => {
  it("below-reorder rows are marked with text, not colour alone", async () => {
    renderScreen();
    await screen.findByText("Chalk");

    // At the reorder level counts as low, as the API's own filter has it.
    expect(rowOf("Chalk").getByText("Low stock")).toBeInTheDocument();
    expect(rowOf("A4 paper").queryByText("Low stock")).not.toBeInTheDocument();
  });

  it("shows each item's balance in its unit, its cost and its campus", async () => {
    renderScreen();
    expect(await screen.findByRole("link", { name: "A4 paper" })).toHaveAttribute(
      "href",
      `/inventory/stock/${STOCK_ITEM_ID}`,
    );

    const paper = rowOf("A4 paper");
    expect(paper.getByText("40.5 ream")).toBeInTheDocument();
    expect(paper.getByText("900.00")).toBeInTheDocument();
    expect(paper.getByText("PAP-A4")).toBeInTheDocument();
    expect(await paper.findByText("Main Campus")).toBeInTheDocument();
    // The chalk has no SKU, average cost, category or storage location.
    expect(rowOf("Chalk").getAllByText("—")).toHaveLength(4);
  });

  it("asks the API for the view the URL holds", async () => {
    setUrl(
      `/inventory/stock?status=inactive&category=${CATEGORY_ID}&campus=${CAMPUS_ID}` +
        "&below_reorder=true&sort=-current_quantity&search=paper",
    );
    renderScreen();
    await screen.findByText("Chalk");

    expect(lastArg(stockItems.fetchStockItemPage)).toEqual(
      expect.objectContaining({
        status: "inactive",
        categoryId: CATEGORY_ID,
        campusId: CAMPUS_ID,
        belowReorder: true,
        ordering: "-current_quantity",
        search: "paper",
      }),
    );
  });

  it("drops a filter value the API would refuse", async () => {
    setUrl("/inventory/stock?status=lost&campus=main&below_reorder=yes");
    renderScreen();
    await screen.findByText("Chalk");

    expect(lastArg(stockItems.fetchStockItemPage)).toEqual(
      expect.objectContaining({
        status: undefined,
        campusId: undefined,
        belowReorder: undefined,
      }),
    );
  });

  it("keeps the filters in the URL and asks again", async () => {
    const user = renderScreen();
    await screen.findByRole("combobox", { name: "Campus" });

    await pick(user, "Status", "Active");
    await pick(user, "Campus", "Main Campus");
    await user.click(screen.getByRole("checkbox", { name: "Low stock" }));

    expect(urlParam("status")).toBe("active");
    expect(urlParam("campus")).toBe(CAMPUS_ID);
    expect(urlParam("below_reorder")).toBe("true");
    await waitFor(() => {
      expect(lastArg(stockItems.fetchStockItemPage)).toEqual(
        expect.objectContaining({ status: "active", campusId: CAMPUS_ID, belowReorder: true }),
      );
    });

    await user.click(screen.getByRole("checkbox", { name: "Low stock" }));
    expect(urlParam("below_reorder")).toBeNull();
  });

  it("says why a filter over a list the viewer cannot read is missing", async () => {
    renderScreen(without(KEEPER, "inventory.asset-category.view", "school.campus.view"));

    expect(
      await screen.findByText("You do not have access to asset categories."),
    ).toBeInTheDocument();
    expect(screen.getByText("You do not have access to campuses.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Campus" })).not.toBeInTheDocument();
  });

  it("tells an empty store from a filter that matches nothing", async () => {
    const user = renderScreen(KEEPER, () => {
      stockItems.fetchStockItemPage.mockResolvedValue(onePage([]));
    });
    expect(await screen.findByText("No stock items yet")).toBeInTheDocument();

    await user.click(screen.getByRole("checkbox", { name: "Low stock" }));

    expect(await screen.findByText("No matching stock items")).toBeInTheDocument();
  });

  it("offers a retry when the list fails to load", async () => {
    const user = renderScreen(KEEPER, () => {
      stockItems.fetchStockItemPage.mockRejectedValueOnce(new Error("offline"));
    });
    expect(await screen.findByText("The stock items could not be loaded.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Chalk")).toBeInTheDocument();
  });
});

describe("stock list actions", () => {
  it("a viewer can neither add nor edit an item", async () => {
    renderScreen(VIEWER);
    await screen.findByText("Chalk");
    await screen.findByText(USER_LOADED);

    expect(screen.queryByRole("button", { name: "New stock item" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Chalk" })).not.toBeInTheDocument();
  });

  it("keeps a row's button and its focus when the campus names arrive later", async () => {
    const campuses = deferred<typeof CAMPUSES>();
    renderScreen(KEEPER, () => {
      jest.mocked(Services.dashboard.fetchCampuses).mockReturnValue(campuses.promise);
    });
    const edit = await screen.findByRole("button", { name: "Edit Chalk" });
    act(() => {
      edit.focus();
    });
    expect(rowOf("Chalk").queryByText("Main Campus")).not.toBeInTheDocument();

    campuses.resolve(CAMPUSES);

    expect(await rowOf("Chalk").findByText("Main Campus")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Chalk" })).toBe(edit);
    expect(edit).toHaveFocus();
  });

  it("says when the category filter lists only part of the categories", async () => {
    renderScreen(KEEPER, () => {
      jest
        .mocked(Services.assetCategories.fetchAssetCategories)
        .mockResolvedValue({ items: [categoryRecord()], isTruncated: true });
    });

    expect(await screen.findByText("Only the first 1 categories are listed.")).toBeInTheDocument();
  });

  it("opens the form on the row's own item, and an empty one for a new item", async () => {
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: "Edit Chalk" }));
    expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("Chalk");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "New stock item" }));

    expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue("");
  });

  it("leaves a form opened since on screen when an earlier save is answered late", async () => {
    const saved = deferred<StockItemRecord>();
    const user = renderScreen();
    stockItems.updateStockItem.mockReturnValue(saved.promise);
    await user.click(await screen.findByRole("button", { name: "Edit Chalk" }));
    await user.type(await screen.findByRole("textbox", { name: "Storage location" }), "Shelf 1");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(stockItems.updateStockItem).toHaveBeenCalled();
    });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Edit A4 paper" }));
    await user.type(await screen.findByRole("textbox", { name: "Name" }), " 80g");
    saved.resolve(chalk);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Chalk saved.");
    });
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("A4 paper 80g");
  });
});
