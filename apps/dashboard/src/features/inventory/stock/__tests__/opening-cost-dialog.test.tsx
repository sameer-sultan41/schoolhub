import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { refusal } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockMovementRecord } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  STOCK_ITEM_ID,
  stockItemRecord,
} from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import { movementRecord } from "@/services/modules/inventory/stock-movements/__tests__/stock-movements-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { StockItemPage } from "../stock-item-page";
import { KEEPER, stubStockReads, without } from "./stock-support";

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

const ACTION = "Correct opening cost";
const stockItems = jest.mocked(Services.stockItems);
const movements = jest.mocked(Services.stockMovements);

const opening = movementRecord({
  id: "47e3d3f5-9204-4125-83ed-f40516273849",
  movement_type: "adjustment",
  quantity: "40.50",
  quantity_delta: "40.50",
  balance_after: "40.50",
  reason: "Opening balance",
  is_opening: true,
});

function renderPage(
  ledger: StockMovementRecord[] = [opening],
  permissions: PermissionKey[] = KEEPER,
) {
  stubStockReads(permissions);
  stockItems.fetchStockItem.mockResolvedValue(stockItemRecord({ unit_cost: "900.00" }));
  movements.fetchStockMovementPage.mockResolvedValue(onePage(ledger));
  renderWithProviders(
    <>
      <StockItemPage itemId={STOCK_ITEM_ID} />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: ACTION }));
  return within(
    await screen.findByRole("dialog", { name: "Correct the opening cost of A4 paper" }),
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  setUrl(`/inventory/stock/${STOCK_ITEM_ID}`);
});

describe("correcting an opening cost", () => {
  it.each<[string, StockMovementRecord[], PermissionKey[]]>([
    // The ledger is newest first.
    ["once other stock has moved", [movementRecord(), opening], KEEPER],
    ["for an item with no movement", [], KEEPER],
    ["without the edit key", [opening], without(KEEPER, "inventory.stock-item.update")],
  ])("is not offered %s", async (_case, ledger, permissions) => {
    renderPage(ledger, permissions);
    await screen.findByText(USER_LOADED);
    await screen.findByText(ledger.length > 0 ? "Opening balance" : "No stock has moved yet.");

    expect(screen.queryByRole("button", { name: ACTION })).not.toBeInTheDocument();
  });

  it("reads the ledger once for the action and the card", async () => {
    renderPage();

    await screen.findByRole("button", { name: ACTION });

    expect(movements.fetchStockMovementPage).toHaveBeenCalledTimes(1);
  });

  it("sends the right cost, closes, and reads the item and its ledger again", async () => {
    const user = renderPage();
    stockItems.correctOpeningCost.mockResolvedValue(stockItemRecord({ unit_cost: "90.00" }));
    const dialog = await openDialog(user);
    const cost = dialog.getByRole("textbox", { name: "Opening unit cost" });
    expect(cost).toHaveValue("900.00");
    // Nothing to correct until the cost differs.
    expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();

    await user.clear(cost);
    await user.type(cost, "90.00");
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Opening cost corrected.");
    });
    expect(stockItems.correctOpeningCost).toHaveBeenCalledWith(STOCK_ITEM_ID, "90.00");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(stockItems.fetchStockItem).toHaveBeenCalledTimes(2);
    });
    expect(movements.fetchStockMovementPage).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["", "This field is required."],
    ["-4", "Enter an amount of 0 or more, with up to 2 decimals."],
    ["4.005", "Enter an amount of 0 or more, with up to 2 decimals."],
  ])("refuses %p before sending it", async (typed, message) => {
    const user = renderPage();
    const dialog = await openDialog(user);
    const cost = dialog.getByRole("textbox", { name: "Opening unit cost" });
    await user.clear(cost);
    if (typed !== "") await user.type(cost, typed);
    await user.click(dialog.getByRole("button", { name: "Save" }));

    expect(await dialog.findByText(message)).toBeInTheDocument();
    expect(stockItems.correctOpeningCost).not.toHaveBeenCalled();
  });

  it("keeps a refused correction open with the reason, and withdraws the action", async () => {
    const reason = "The opening cost is fixed once other stock has moved.";
    const user = renderPage();
    stockItems.correctOpeningCost.mockRejectedValue(refusal("unit_cost", reason));
    const dialog = await openDialog(user);
    const cost = dialog.getByRole("textbox", { name: "Opening unit cost" });
    await user.clear(cost);
    await user.type(cost, "90");
    movements.fetchStockMovementPage.mockResolvedValue(onePage([movementRecord(), opening]));
    await user.click(dialog.getByRole("button", { name: "Save" }));

    expect(await dialog.findByText(reason)).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    // The page's buttons can be found again only once the dialog is gone.
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ACTION })).not.toBeInTheDocument();
  });
});
