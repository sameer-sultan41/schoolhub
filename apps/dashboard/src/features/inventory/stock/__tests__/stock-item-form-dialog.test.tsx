import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { refusal, submitTwice } from "@/features/inventory/assets/__tests__/assets-support";
import { queryKeys } from "@/lib/query-client";
import { Services, type StockItemRecord } from "@/services";
import { CAMPUS_ID } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { STOCK_ITEMS_RESOURCE } from "@/services/modules/inventory/stock-items/stock-items-constant";
import {
  STOCK_ITEM_ID,
  stockItemRecord,
} from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { pick } from "@/test-fixtures/list-screen";
import { renderWithClient } from "@/test-utils";

import { StockItemFormDialog } from "../stock-item-form-dialog";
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
const onOpenChange = jest.fn();

function dialog(record?: StockItemRecord) {
  return <StockItemFormDialog onOpenChange={onOpenChange} record={record} />;
}

function renderDialog(record?: StockItemRecord, permissions = KEEPER) {
  stubStockReads(permissions);
  return { user: userEvent.setup(), ...renderWithClient(dialog(record)) };
}

const textbox = (name: string) => screen.getByRole("textbox", { name });
const save = () => screen.getByRole("button", { name: "Save" });

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByRole("combobox", { name: "Campus" });
  await user.type(textbox("Name"), "A4 paper");
  await user.type(textbox("Unit"), "ream");
  await pick(user, "Campus", "Main Campus");
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("a new stock item", () => {
  it("is created with its opening stock", async () => {
    stockItems.createStockItem.mockResolvedValue(stockItemRecord());
    const { user } = renderDialog();
    await fillRequired(user);
    await user.type(textbox("Opening quantity"), "40.50");
    await user.type(textbox("Opening unit cost"), "900");
    await user.click(save());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(stockItems.createStockItem).toHaveBeenCalledWith({
      name: "A4 paper",
      sku: "",
      asset_category_id: null,
      unit: "ream",
      campus_id: CAMPUS_ID,
      storage_location: "",
      reorder_level: "0",
      opening_quantity: "40.50",
      opening_unit_cost: "900",
    });
    expect(toast.success).toHaveBeenCalledWith("A4 paper saved.");
  });

  it("refuses a cost for no opening quantity, before the server does", async () => {
    const { user } = renderDialog();
    await fillRequired(user);
    await user.type(textbox("Opening unit cost"), "900");
    await user.click(save());

    await waitFor(() => {
      expect(textbox("Opening unit cost")).toHaveAccessibleDescription(
        "Enter the opening quantity this cost is for.",
      );
    });
    expect(stockItems.createStockItem).not.toHaveBeenCalled();
  });

  it("shows a taken SKU under the SKU and keeps what was typed", async () => {
    const issue = "This campus already has a stock item with this SKU.";
    stockItems.createStockItem.mockRejectedValue(refusal("sku", issue));
    const { user } = renderDialog();
    await fillRequired(user);
    await user.type(textbox("SKU"), "PAP-A4");
    await user.click(save());

    await waitFor(() => {
      expect(textbox("SKU")).toHaveAccessibleDescription(new RegExp(issue));
    });
    expect(textbox("Name")).toHaveValue("A4 paper");
    expect(textbox("SKU")).toHaveValue("PAP-A4");
    expect(screen.queryByText(/^No answer came back/)).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("says after a lost answer that the item may exist, and reads the list again", async () => {
    stockItems.createStockItem.mockRejectedValueOnce(lostAnswer());
    const { user, queryClient } = renderDialog();
    const listKey = queryKeys.list(INVENTORY_QUERY_MODULE, STOCK_ITEMS_RESOURCE);
    queryClient.setQueryData(listKey, []);
    await fillRequired(user);
    await user.click(save());

    expect(
      await screen.findByText(/^No answer came back, so this item may already have been added\./),
    ).toBeInTheDocument();
    expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(true);
    expect(textbox("Name")).toHaveValue("A4 paper");
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("sends one request for a double submit", async () => {
    let finish: (record: StockItemRecord) => void = () => undefined;
    stockItems.createStockItem.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { user } = renderDialog();
    await fillRequired(user);
    submitTwice(textbox("Name"));
    await waitFor(() => {
      expect(stockItems.createStockItem).toHaveBeenCalled();
    });
    finish(stockItemRecord());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(stockItems.createStockItem).toHaveBeenCalledTimes(1);
  });

  it("offers no closed campus", async () => {
    stubStockReads(KEEPER);
    closeCityCampus();
    renderWithClient(dialog());
    const user = userEvent.setup();

    await user.click(await screen.findByRole("combobox", { name: "Campus" }));

    expect(await screen.findByRole("option", { name: "Main Campus" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "City Campus" })).not.toBeInTheDocument();
  });

  it("cannot be saved by a viewer who cannot choose its campus", async () => {
    renderDialog(undefined, without(KEEPER, "school.campus.view"));

    expect(await screen.findByText("You do not have access to campuses.")).toBeInTheDocument();
    expect(save()).toBeDisabled();
  });
});

describe("editing a stock item", () => {
  it("sends only what changed", async () => {
    stockItems.updateStockItem.mockResolvedValue(stockItemRecord());
    const { user } = renderDialog(stockItemRecord());
    expect(save()).toBeDisabled();

    await user.clear(textbox("Reorder level"));
    await user.type(textbox("Reorder level"), "15");
    await user.click(save());

    await waitFor(() => {
      expect(stockItems.updateStockItem).toHaveBeenCalledWith(STOCK_ITEM_ID, {
        reorder_level: "15",
      });
    });
  });

  it("fixes the campus and offers no way to set the balance or the cost", async () => {
    renderDialog(stockItemRecord());

    const campus = await screen.findByRole("combobox", { name: "Campus" });
    expect(campus).toBeDisabled();
    expect(campus).toHaveTextContent("Main Campus");
    expect(campus).toHaveAccessibleDescription(
      "A stock item stays on its campus. Transfer its stock instead.",
    );
    expect(
      screen.queryByRole("textbox", { name: /opening|cost|in stock/i }),
    ).not.toBeInTheDocument();
  });

  it("shows the server's refusal of a used unit under the unit", async () => {
    const issue = "The unit is fixed once the item has a movement.";
    stockItems.updateStockItem.mockRejectedValue(refusal("unit", issue));
    const { user } = renderDialog(stockItemRecord());
    await user.clear(textbox("Unit"));
    await user.type(textbox("Unit"), "box");
    await user.click(save());

    await waitFor(() => {
      expect(textbox("Unit")).toHaveAccessibleDescription(new RegExp(issue));
    });
    expect(textbox("Unit")).toHaveValue("box");
  });

  it("takes a refetched record into an untouched form", async () => {
    const { rerender } = renderDialog(stockItemRecord());
    expect(textbox("Storage location")).toHaveValue("Shelf 2");

    rerender(dialog(stockItemRecord({ storage_location: "Shelf 9" })));

    await waitFor(() => {
      expect(textbox("Storage location")).toHaveValue("Shelf 9");
    });
    expect(save()).toBeDisabled();
  });

  it("keeps a touched form through a refetch and does not undo the other edit", async () => {
    stockItems.updateStockItem.mockResolvedValue(stockItemRecord());
    const { user, rerender } = renderDialog(stockItemRecord());
    await user.clear(textbox("Name"));
    await user.type(textbox("Name"), "A4 paper 80g");

    rerender(dialog(stockItemRecord({ storage_location: "Shelf 9" })));
    expect(textbox("Name")).toHaveValue("A4 paper 80g");
    await user.click(save());

    await waitFor(() => {
      expect(stockItems.updateStockItem).toHaveBeenCalledWith(STOCK_ITEM_ID, {
        name: "A4 paper 80g",
      });
    });
  });
});
