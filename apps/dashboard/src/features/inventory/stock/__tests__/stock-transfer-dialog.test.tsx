import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { refusal } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockItemRecord } from "@/services";
import {
  STOCK_ITEM_ID,
  stockItemRecord,
  TARGET_ITEM_ID,
  targetItemRecord,
} from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import { movementRecord } from "@/services/modules/inventory/stock-movements/__tests__/stock-movements-fixtures";
import { pick } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";

import { StockTransferDialog } from "../stock-transfer-dialog";
import { closeCityCampus, KEEPER, lostAnswer, stubStockReads, without } from "./stock-support";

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
const transfer = jest.mocked(Services.stockMovements).transferStock;
const onOpenChange = jest.fn();

/** `stub` changes the reads before the first request goes out. */
function renderDialog({
  item = stockItemRecord(),
  permissions = KEEPER,
  stub,
}: { item?: StockItemRecord; permissions?: typeof KEEPER; stub?: () => void } = {}) {
  stubStockReads(permissions);
  transfer.mockReset().mockResolvedValue({
    outgoing: movementRecord({ movement_type: "transfer_out" }),
    incoming: movementRecord({ movement_type: "transfer_in", quantity_delta: "5.00" }),
  });
  stub?.();
  renderWithProviders(<StockTransferDialog item={item} onOpenChange={onOpenChange} />);
  return userEvent.setup();
}

const quantity = () => screen.getByRole("textbox", { name: "Quantity" });
const submit = () => screen.getByRole("button", { name: "Transfer" });
const CITY = "City Campus (3 ream there)";
const NO_TARGET =
  "No other campus you can see has an active item with the SKU PAP-A4 counted in ream. " +
  "Stock can be transferred only where such an item exists.";

beforeEach(() => {
  jest.clearAllMocks();
});

describe("transferring stock", () => {
  it("moves it to the chosen campus's item", async () => {
    const user = renderDialog();
    await screen.findByRole("combobox", { name: "Transfer to" });
    await pick(user, "Transfer to", CITY);
    await user.type(quantity(), "5");
    await user.type(screen.getByRole("textbox", { name: "Reason" }), "Short there");
    await user.click(submit());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(transfer).toHaveBeenCalledWith(
      {
        from_item_id: STOCK_ITEM_ID,
        to_item_id: TARGET_ITEM_ID,
        quantity: "5",
        reason: "Short there",
      },
      expect.stringMatching(/^[0-9a-f-]{36}$/),
    );
    expect(toast.success).toHaveBeenCalledWith("5 ream transferred.");
  });

  it("sends nothing without a campus or above the balance", async () => {
    const user = renderDialog();
    await screen.findByRole("combobox", { name: "Transfer to" });
    await user.type(quantity(), "41");
    await user.click(submit());

    expect(await screen.findByText("Choose a campus.")).toBeInTheDocument();
    expect(quantity()).toHaveAccessibleDescription("Only 40.5 ream in stock.");
    expect(transfer).not.toHaveBeenCalled();
  });

  it("reuses the key when the answer to the first try was lost", async () => {
    const user = renderDialog();
    transfer.mockRejectedValueOnce(lostAnswer());
    await screen.findByRole("combobox", { name: "Transfer to" });
    await pick(user, "Transfer to", CITY);
    await user.type(quantity(), "5");
    await user.click(submit());
    await screen.findByText("We could not reach the server. Check your connection.");
    await user.click(submit());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    const keys = transfer.mock.calls.map(([, key]) => key);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("shows the server's refusal of the target under it", async () => {
    const issue = "Choose the same item on another campus.";
    const user = renderDialog();
    transfer.mockRejectedValue(refusal("to_item_id", issue));
    await screen.findByRole("combobox", { name: "Transfer to" });
    await pick(user, "Transfer to", CITY);
    await user.type(quantity(), "5");
    await user.click(submit());

    expect(await screen.findByText(issue)).toBeInTheDocument();
    expect(quantity()).toHaveValue("5");
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe("when there is nowhere to transfer to", () => {
  it("says an item without a SKU cannot be matched, and does not search for one", () => {
    renderDialog({ item: stockItemRecord({ sku: "" }) });

    expect(screen.getByText(/This item has no SKU\./)).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    expect(stockItems.fetchTransferTargets).not.toHaveBeenCalled();
  });

  it("says no other campus keeps the item", async () => {
    renderDialog({
      stub: () => {
        stockItems.fetchTransferTargets.mockResolvedValue({ items: [], isTruncated: false });
      },
    });

    expect(await screen.findByText(NO_TARGET)).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    expect(screen.queryByRole("textbox", { name: "Quantity" })).not.toBeInTheDocument();
  });

  it("does not offer an item on a closed campus", async () => {
    renderDialog({ stub: closeCityCampus });

    expect(await screen.findByText(NO_TARGET)).toBeInTheDocument();
  });

  it("says when the search was cut short", async () => {
    renderDialog({
      stub: () => {
        stockItems.fetchTransferTargets.mockResolvedValue({
          items: [targetItemRecord()],
          isTruncated: true,
        });
      },
    });

    expect(
      await screen.findByText(/Too many items match this SKU to check them all/),
    ).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Transfer to" })).toBeInTheDocument();
  });

  it("does not say there is none when the search was cut short", async () => {
    renderDialog({
      stub: () => {
        stockItems.fetchTransferTargets.mockResolvedValue({ items: [], isTruncated: true });
      },
    });

    expect(
      await screen.findByText(/Too many items match this SKU to check them all/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/No other campus/)).not.toBeInTheDocument();
    expect(submit()).toBeDisabled();
  });

  it("says a viewer who cannot read the campuses has none to choose from", async () => {
    renderDialog({ permissions: without(KEEPER, "school.campus.view") });

    expect(await screen.findByText("You do not have access to campuses.")).toBeInTheDocument();
    expect(submit()).toBeDisabled();
  });

  it("offers a retry when the items fail to load", async () => {
    const user = renderDialog({
      stub: () => {
        stockItems.fetchTransferTargets.mockRejectedValueOnce(new Error("offline"));
      },
    });
    expect(
      await screen.findByText("The items on other campuses could not be loaded."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("combobox", { name: "Transfer to" })).toBeInTheDocument();
  });
});
