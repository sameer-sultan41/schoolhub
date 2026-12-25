import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { refusal } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockItemRecord } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  purchaseRecord,
  STOCK_ITEM_ID,
  stockItemRecord,
} from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import { movementRecord } from "@/services/modules/inventory/stock-movements/__tests__/stock-movements-fixtures";
import { numberedPage } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { StockItemPage } from "../stock-item-page";
import { KEEPER, lostAnswer, stubStockReads, VIEWER, without } from "./stock-support";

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
const movements = jest.mocked(Services.stockMovements);

/** `stub` changes the reads before the first request goes out. */
function renderPage(
  item: StockItemRecord = stockItemRecord(),
  permissions: PermissionKey[] = KEEPER,
  stub?: () => void,
) {
  stubStockReads(permissions);
  stockItems.fetchStockItem.mockResolvedValue(item);
  stub?.();
  renderWithProviders(
    <>
      <StockItemPage itemId={STOCK_ITEM_ID} />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

const ADJUSTER: PermissionKey[] = [
  ...VIEWER,
  "inventory.stock-adjustment.view",
  "inventory.stock-movement.adjust",
];
const ACTIONS = [
  "Edit",
  "Deactivate",
  "Reactivate",
  "Adjust or write off",
  "Transfer",
  "Return",
  "Issue",
];
const shownActions = () =>
  ACTIONS.filter((name) => screen.queryByRole("button", { name }) !== null);
const heading = (name = "A4 paper") => screen.findByRole("heading", { name });

beforeEach(() => {
  jest.clearAllMocks();
  setUrl(`/inventory/stock/${STOCK_ITEM_ID}`);
});

describe("stock item actions", () => {
  const empty = stockItemRecord({ current_quantity: "0.00" });
  const inactive = stockItemRecord({ status: "inactive" });

  it.each<[string, StockItemRecord, PermissionKey[], string[]]>([
    [
      "with stock",
      stockItemRecord(),
      KEEPER,
      ["Edit", "Deactivate", "Transfer", "Return", "Issue"],
    ],
    ["without stock", empty, KEEPER, ["Edit", "Deactivate", "Return"]],
    ["inactive", inactive, KEEPER, ["Edit", "Reactivate", "Transfer", "Return", "Issue"]],
    ["to a viewer", stockItemRecord(), VIEWER, []],
    [
      "without the movement key",
      stockItemRecord(),
      without(KEEPER, "inventory.stock-movement.create"),
      ["Edit", "Deactivate"],
    ],
    [
      "without the ledger's view key, which a movement needs too",
      stockItemRecord(),
      without(KEEPER, "inventory.stock-movement.view"),
      ["Edit", "Deactivate"],
    ],
    [
      "without the update key",
      stockItemRecord(),
      without(KEEPER, "inventory.stock-item.update"),
      ["Transfer", "Return", "Issue"],
    ],
    [
      "to someone who may only ask for adjustments",
      stockItemRecord(),
      ADJUSTER,
      ["Adjust or write off"],
    ],
    [
      "without the adjustments' view key, which a request needs too",
      stockItemRecord(),
      without(ADJUSTER, "inventory.stock-adjustment.view"),
      [],
    ],
  ])("an item %s offers only what it allows", async (_case, item, permissions, expected) => {
    renderPage(item, permissions);
    await heading();
    await screen.findByText(USER_LOADED);

    expect(shownActions()).toEqual(expected);
  });

  it.each([
    ["Edit", "Edit stock item"],
    ["Transfer", "Transfer A4 paper"],
    ["Return", "Return A4 paper"],
    ["Issue", "Issue A4 paper"],
  ])("%s opens its own dialog, and Cancel closes it", async (action, title) => {
    const user = renderPage();
    await user.click(await screen.findByRole("button", { name: action }));

    const dialog = await screen.findByRole("dialog", { name: title });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("adjusts this item, with no other to choose", async () => {
    const user = renderPage(stockItemRecord(), ADJUSTER);
    await user.click(await screen.findByRole("button", { name: "Adjust or write off" }));

    const dialog = await screen.findByRole("dialog", { name: "Adjust or write off A4 paper" });
    expect(within(dialog).queryByRole("button", { name: "Choose an item" })).toBeNull();
  });

  it.each([
    ["Deactivate", "active", "inactive", "Stock item deactivated."],
    ["Reactivate", "inactive", "active", "Stock item reactivated."],
  ] as const)("%s asks first, then sends the status", async (action, status, next, message) => {
    const user = renderPage(stockItemRecord({ status }));
    stockItems.setStockItemStatus.mockResolvedValue(stockItemRecord({ status: next }));
    await user.click(await screen.findByRole("button", { name: action }));
    expect(stockItems.setStockItemStatus).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("alertdialog", { name: `${action} A4 paper?` });
    await user.click(within(dialog).getByRole("button", { name: action }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(message);
    });
    expect(stockItems.setStockItemStatus).toHaveBeenCalledWith(STOCK_ITEM_ID, next);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("keeps a refused status change open with the reason, and reads the item again", async () => {
    const user = renderPage();
    stockItems.setStockItemStatus.mockRejectedValue(refusal("status", "Refused for now."));
    await user.click(await screen.findByRole("button", { name: "Deactivate" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Deactivate" }));

    expect(await within(dialog).findByText("Refused for now.")).toBeInTheDocument();
    expect(stockItems.fetchStockItem).toHaveBeenCalledTimes(2);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("re-reads the balance when the server refuses the quantity", async () => {
    const user = renderPage();
    movements.recordStockMovement.mockRejectedValue(
      refusal("quantity", "Only 3.00 ream in stock."),
    );
    await user.click(await screen.findByRole("button", { name: "Issue" }));
    await user.type(await screen.findByRole("textbox", { name: "Quantity" }), "40");
    stockItems.fetchStockItem.mockResolvedValue(stockItemRecord({ current_quantity: "3.00" }));
    await user.click(screen.getByRole("button", { name: "Issue" }));

    expect(await screen.findByText("Only 3.00 ream in stock.")).toBeInTheDocument();
    expect(await screen.findByText("3 ream in stock.")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Quantity" })).toHaveValue("40");
  });

  it("does not re-read after a lost answer, so the retry is not refused here", async () => {
    const user = renderPage();
    movements.recordStockMovement.mockRejectedValue(lostAnswer());
    await user.click(await screen.findByRole("button", { name: "Issue" }));
    await user.type(await screen.findByRole("textbox", { name: "Quantity" }), "40");
    await user.click(screen.getByRole("button", { name: "Issue" }));
    await screen.findByText("We could not reach the server. Check your connection.");

    // The page's read and the one the dialog made as it opened.
    expect(stockItems.fetchStockItem).toHaveBeenCalledTimes(2);
  });
});

describe("stock item facts", () => {
  it("shows the balance, the cost and where the item is kept", async () => {
    renderPage(stockItemRecord(), VIEWER);
    await heading();

    expect(screen.getByText("40.5 ream")).toBeInTheDocument();
    expect(screen.getByText("10 ream")).toBeInTheDocument();
    expect(screen.getByText("Shelf 2")).toBeInTheDocument();
    expect(await screen.findByText("Main Campus")).toBeInTheDocument();
    expect(screen.queryByText("Low stock")).not.toBeInTheDocument();
  });

  it("says in words that the item is low and inactive", async () => {
    renderPage(stockItemRecord({ current_quantity: "0.00", status: "inactive", unit_cost: null }));
    await heading();

    expect(screen.getByText("Low stock")).toBeInTheDocument();
    expect(screen.getByText("Inactive")).toBeInTheDocument();
  });
});

describe("stock ledger", () => {
  it("shows each movement signed, with the balance it left, who and the reference", async () => {
    renderPage(undefined, undefined, () => {
      movements.fetchStockMovementPage.mockResolvedValue(
        onePage([
          movementRecord(),
          movementRecord({
            id: "47e3d3f5-9204-4125-83ed-f40516273849",
            movement_type: "adjustment",
            quantity_delta: "40.50",
            balance_after: "40.50",
            issued_to_staff_id: null,
            issued_to_staff_name: null,
            reference: "",
            reason: "Opening balance",
          }),
        ]),
      );
    });

    const ledger = within(await screen.findByRole("table", { name: "Stock movements" }));
    const [, issue, opening] = ledger.getAllByRole("row");
    const cells = (row?: HTMLElement) =>
      row
        ? within(row)
            .getAllByRole("cell")
            .slice(1)
            .map((cell) => cell.textContent)
        : [];
    expect(cells(issue)).toEqual(["Issue", "-5", "35.5", "Ayesha Khan", "Exam week", "—"]);
    expect(cells(opening)).toEqual(["Adjustment", "+40.5", "40.5", "—", "—", "Opening balance"]);
    expect(movements.fetchStockMovementPage).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, stockItemId: STOCK_ITEM_ID }),
    );
  });

  it.each([
    ["issue_out", "Stock request"],
    ["purchase_in", "Delivery"],
    ["adjustment", "—"],
    ["write_off", "—"],
  ] as const)("never prints the id a movement of type %s refers to", async (type, shown) => {
    const reference = "47e3d3f5-9204-4125-83ed-f40516273849";
    renderPage(undefined, undefined, () => {
      movements.fetchStockMovementPage.mockResolvedValue(
        onePage([movementRecord({ movement_type: type, reference, reason: "Checked" })]),
      );
    });

    const ledger = within(await screen.findByRole("table", { name: "Stock movements" }));
    const cells = ledger.getAllByRole("cell").map((cell) => cell.textContent);
    expect(cells.slice(-2)).toEqual([shown, "Checked"]);
  });

  it("pages through a long ledger", async () => {
    const user = renderPage(undefined, undefined, () => {
      movements.fetchStockMovementPage.mockImplementation((query) =>
        Promise.resolve(
          numberedPage([movementRecord({ reference: `Page ${String(query?.page)}` })], {
            page: query?.page,
            totalPages: 2,
          }),
        ),
      );
    });
    expect(await screen.findByText("Page 1")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findByText("Page 2")).toBeInTheDocument();
  });

  it("is neither shown nor read without its key", async () => {
    renderPage(stockItemRecord(), VIEWER);
    await screen.findByText("Paper World");
    await screen.findByText(USER_LOADED);

    expect(screen.queryByText("Stock movements")).not.toBeInTheDocument();
    expect(movements.fetchStockMovementPage).not.toHaveBeenCalled();
  });
});

describe("purchase history", () => {
  it("shows who supplied the item, how much and at which price", async () => {
    renderPage();

    const purchases = within(await screen.findByRole("table", { name: "Purchase history" }));
    expect(purchases.getByText("Paper World")).toBeInTheDocument();
    expect(purchases.getByText("20")).toBeInTheDocument();
    expect(purchases.getByText("880.00")).toBeInTheDocument();
    expect(purchases.getByText("PO-2026-0007")).toBeInTheDocument();
    expect(stockItems.fetchStockPurchasePage).toHaveBeenCalledWith(
      STOCK_ITEM_ID,
      expect.objectContaining({ page: 1 }),
    );
  });

  it.each<[string, PermissionKey[], string[]]>([
    [
      "links each order for a viewer who may open it",
      [...KEEPER, "inventory.purchase-order.view"],
      [`/inventory/purchase-orders/${purchaseRecord().purchase_order_id}`],
    ],
    [
      "names each order without a link for a viewer who may not open it",
      without(KEEPER, "inventory.purchase-order.view"),
      [],
    ],
  ])("%s", async (_what, permissions, hrefs) => {
    renderPage(undefined, permissions);

    expect(await screen.findByText("PO-2026-0007")).toBeInTheDocument();
    await screen.findByText(USER_LOADED);
    const links = screen.queryAllByRole("link", { name: "PO-2026-0007" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual(hrefs);
  });

  it("says when nothing was received", async () => {
    renderPage(undefined, undefined, () => {
      stockItems.fetchStockPurchasePage.mockResolvedValue(onePage([]));
    });

    expect(
      await screen.findByText("Nothing has been received on a purchase order yet."),
    ).toBeInTheDocument();
  });
});

describe("a stock item that does not load", () => {
  it("says an unknown item is not found", async () => {
    renderPage(undefined, undefined, () => {
      stockItems.fetchStockItem.mockRejectedValue(
        new ApiError({
          code: "not_found",
          message: "Not found.",
          status: 404,
          url: "/stock-items",
        }),
      );
    });

    expect(await screen.findByText("Stock item not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to stock" })).toHaveAttribute(
      "href",
      "/inventory/stock",
    );
  });

  it("offers a retry for any other failure", async () => {
    const user = renderPage(undefined, undefined, () => {
      stockItems.fetchStockItem.mockRejectedValueOnce(new Error("offline"));
    });
    expect(await screen.findByText("The stock item could not be loaded.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await heading()).toBeInTheDocument();
  });
});
