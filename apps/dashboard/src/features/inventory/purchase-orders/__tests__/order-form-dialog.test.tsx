import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { PermissionKey } from "@schoolhub/types";

import { refusal, submitTwice } from "@/features/inventory/assets/__tests__/assets-support";
import { queryKeys } from "@/lib/query-client";
import { Services, type PurchaseOrderRecord } from "@/services";
import { categoryRecord } from "@/services/modules/inventory/asset-categories/__tests__/asset-categories-fixtures";
import {
  CAMPUS_ID,
  onePage,
  OTHER_CAMPUS_ID,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  ASSET_CATEGORY_ID,
  assetLine,
  EXPENSE_CATEGORY_ID,
  ORDER_ID,
  orderRecord,
  OTHER_STOCK_ITEM_ID,
  STOCK_ITEM_ID,
  stockLine,
} from "@/services/modules/inventory/purchase-orders/__tests__/purchase-orders-fixtures";
import {
  SUPPLIER_ID,
  supplierRecord,
} from "@/services/modules/inventory/suppliers/__tests__/suppliers-fixtures";
import { pick } from "@/test-fixtures/list-screen";
import { renderWithClient, setUrl } from "@/test-utils";

import { OrderFormDialog } from "../order-form-dialog";
import {
  financeOff,
  lineOf,
  lostAnswer,
  PURCHASER,
  stubOrderReads,
} from "./purchase-orders-support";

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

const OUTDATED =
  "The lines or the campus of this order were changed while you were editing. Load the saved ones to save; your other changes are kept.";

const orders = jest.mocked(Services.purchaseOrders);
const stockItems = jest.mocked(Services.stockItems);

type User = ReturnType<typeof userEvent.setup>;

async function renderForm(
  record?: PurchaseOrderRecord,
  permissions: PermissionKey[] = PURCHASER,
  stub?: () => void,
) {
  const onOpenChange = jest.fn();
  const onSaved = jest.fn();
  stubOrderReads(permissions);
  stub?.();
  const form = (live?: PurchaseOrderRecord) => (
    <OrderFormDialog record={live} onOpenChange={onOpenChange} onSaved={onSaved} />
  );
  const { rerender, unmount, queryClient } = renderWithClient(form(record));
  const invalidate = jest.spyOn(queryClient, "invalidateQueries");
  await screen.findByRole("combobox", { name: "Supplier" });
  await screen.findByRole("combobox", { name: "Campus" });
  return {
    user: userEvent.setup(),
    onOpenChange,
    onSaved,
    invalidate,
    unmount,
    refetch: (live: PurchaseOrderRecord) => {
      rerender(form(live));
    },
  };
}

const button = (name: string) => screen.getByRole("button", { name });
const save = () => button("Save");
const notes = () => screen.getByRole("textbox", { name: "Notes" });
const totals = () => within(screen.getByRole("group", { name: "Totals" }));

async function pickInLine(
  user: User,
  line: ReturnType<typeof lineOf>,
  field: string,
  option: string,
) {
  await user.click(await line.findByRole("combobox", { name: field }));
  await user.click(await screen.findByRole("option", { name: option }));
}

/** Waits for a line's select to show `value`. */
async function expectChosen(line: ReturnType<typeof lineOf>, field: string, value: string) {
  await waitFor(() => {
    expect(line.getByRole("combobox", { name: field })).toHaveTextContent(value);
  });
}

/** Picks a line's stock item, by the start of its name. */
async function pickStock(user: User, line: ReturnType<typeof lineOf>, name: RegExp) {
  await user.click(await line.findByRole("button", { name: "Choose a stock item" }));
  await user.click(await screen.findByRole("button", { name }));
}

const stockOf = (line: ReturnType<typeof lineOf>) =>
  within(line.getByRole("group", { name: "Stock item" }));

async function pickSupplierAndCampus(user: User) {
  await pick(user, "Supplier", "Paper World");
  await pick(user, "Campus", "Main Campus");
}

/** Adds ten reams at 450.50 as line 1. */
async function addPaper(user: User) {
  await user.click(button("Add stock item"));
  const line = lineOf(1, "stock item");
  await pickStock(user, line, /^A4 paper/);
  await user.type(line.getByRole("textbox", { name: "Quantity" }), "10");
  await user.type(line.getByRole("textbox", { name: "Unit price" }), "450.50");
  return line;
}

beforeEach(() => {
  jest.clearAllMocks();
  setUrl("/inventory/purchase-orders");
});

describe("writing an order", () => {
  it("line editor recomputes the displayed total and submits no total", async () => {
    orders.createPurchaseOrder.mockResolvedValue(orderRecord());
    const { user, onOpenChange, onSaved } = await renderForm();
    await pickSupplierAndCampus(user);
    const line = await addPaper(user);
    await user.type(screen.getByRole("textbox", { name: "Tax" }), "95");

    expect(line.getByText("Line total: 4,505.00")).toBeInTheDocument();
    expect(totals().getByText("4,505.00")).toBeInTheDocument();
    expect(totals().getByText("4,600.00")).toBeInTheDocument();

    const quantity = line.getByRole("textbox", { name: "Quantity" });
    await user.clear(quantity);
    await user.type(quantity, "0.3");
    expect(totals().getByText("135.15")).toBeInTheDocument();
    expect(totals().getByText("230.15")).toBeInTheDocument();
    await user.click(save());

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith(orderRecord());
    });
    expect(orders.createPurchaseOrder.mock.calls).toEqual([
      [
        {
          supplier_id: SUPPLIER_ID,
          campus_id: CAMPUS_ID,
          expense_category_id: null,
          expected_date: null,
          tax_amount: "95.00",
          notes: "",
          lines: [
            {
              item_type: "stock_item",
              stock_item_id: STOCK_ITEM_ID,
              quantity: "0.30",
              unit_price: "450.50",
            },
          ],
        },
      ],
    ]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("points to the list, read again, when the answer to a new draft was lost", async () => {
    orders.createPurchaseOrder.mockRejectedValue(lostAnswer());
    const { user, onOpenChange, invalidate } = await renderForm();
    await pickSupplierAndCampus(user);
    await user.click(save());

    expect(await screen.findByText(/Check the list of orders/)).toBeInTheDocument();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.module("inventory") });
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("says when the asset categories are cut short", async () => {
    const { user } = await renderForm(undefined, PURCHASER, () => {
      jest.mocked(Services.assetCategories.fetchAssetCategories).mockResolvedValue({
        items: [categoryRecord({ id: ASSET_CATEGORY_ID, name: "Computers" })],
        isTruncated: true,
      });
    });
    await user.click(button("Add asset"));

    expect(
      await lineOf(1, "asset").findByText("Only the first 1 categories are listed."),
    ).toBeInTheDocument();
  });

  it("asset lines accept whole numbers only", async () => {
    orders.createPurchaseOrder.mockResolvedValue(orderRecord());
    const { user } = await renderForm();
    await pickSupplierAndCampus(user);
    await user.click(button("Add asset"));
    const line = lineOf(1, "asset");
    await pickInLine(user, line, "Asset category", "Computers");
    await user.type(line.getByRole("textbox", { name: "Description" }), "Dell Latitude");
    await user.type(line.getByRole("textbox", { name: "Unit price" }), "150000");
    const quantity = line.getByRole("textbox", { name: "Quantity" });
    await user.type(quantity, "1.5");
    await user.click(save());

    expect(await line.findByText("Enter a whole number from 1 to 200.")).toBeInTheDocument();
    expect(orders.createPurchaseOrder).not.toHaveBeenCalled();

    await user.clear(quantity);
    await user.type(quantity, "2");
    await user.click(save());
    await waitFor(() => {
      expect(orders.createPurchaseOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          lines: [
            {
              item_type: "asset",
              asset_category_id: ASSET_CATEGORY_ID,
              description: "Dell Latitude",
              quantity: "2.00",
              unit_price: "150000.00",
            },
          ],
        }),
      );
    });
  });

  it("offers the campus's stock items only once a campus is chosen, each on one line", async () => {
    const { user } = await renderForm();
    expect(button("Add stock item")).toBeDisabled();
    expect(screen.getByText("Choose a campus to add its stock items.")).toBeInTheDocument();
    await pickSupplierAndCampus(user);
    await addPaper(user);
    expect(stockItems.fetchOrderableStockItems).toHaveBeenCalledWith(CAMPUS_ID, "");

    await user.click(button("Add stock item"));
    await user.click(lineOf(2, "stock item").getByRole("button", { name: "Choose a stock item" }));
    expect(await screen.findByRole("button", { name: /^Chalk/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^A4 paper/ })).not.toBeInTheDocument();
  });

  it("finds a stock item by searching the campus's stock, and can change it", async () => {
    orders.createPurchaseOrder.mockResolvedValue(orderRecord());
    const { user } = await renderForm();
    await pickSupplierAndCampus(user);
    const line = await addPaper(user);
    const change = line.getByRole("button", { name: "Choose another stock item" });
    expect(change).toHaveAccessibleDescription("A4 paper (ream)");

    await user.click(change);
    await screen.findByRole("button", { name: /^Chalk/ });
    await user.type(screen.getByRole("textbox", { name: "Search stock items" }), "chalk");
    await waitFor(() => {
      expect(stockItems.fetchOrderableStockItems).toHaveBeenLastCalledWith(CAMPUS_ID, "chalk");
    });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /^A4 paper/ })).not.toBeInTheDocument();
    });
    await user.click(await screen.findByRole("button", { name: /^Chalk/ }));

    expect(stockOf(line).getByText("Chalk (box)")).toBeInTheDocument();
    expect(stockOf(line).queryByText("A4 paper (ream)")).not.toBeInTheDocument();
    await user.click(save());
    await waitFor(() => {
      expect(orders.createPurchaseOrder).toHaveBeenCalledWith(
        expect.objectContaining({
          lines: [expect.objectContaining({ stock_item_id: OTHER_STOCK_ITEM_ID })],
        }),
      );
    });
  });

  it("asks for the stock item of a line that has none", async () => {
    const { user } = await renderForm();
    await pickSupplierAndCampus(user);
    await user.click(button("Add stock item"));
    await user.click(save());

    const choose = lineOf(1, "stock item").getByRole("button", { name: "Choose a stock item" });
    await waitFor(() => {
      expect(choose).toBeInvalid();
    });
    expect(choose).toHaveAccessibleDescription("This field is required.");
    expect(orders.createPurchaseOrder).not.toHaveBeenCalled();
  });

  it("marks a refused stock item invalid, and still says which item it is", async () => {
    const { user } = await renderForm(orderRecord());
    const change = await lineOf(1, "stock item").findByRole("button", {
      name: "Choose another stock item",
    });
    expect(change).toBeValid();
    orders.updatePurchaseOrder.mockRejectedValue(
      refusal("lines.0.stock_item_id", "This item is inactive."),
    );
    await user.type(notes(), "Soon");
    await user.click(save());

    await waitFor(() => {
      expect(change).toBeInvalid();
    });
    expect(change).toHaveAccessibleDescription("A4 paper (ream) This item is inactive.");
  });

  it("asks before a new campus clears the stock lines, and keeps the asset lines", async () => {
    const { user } = await renderForm(orderRecord());
    await pick(user, "Campus", "City Campus");
    const question = within(await screen.findByRole("alertdialog"));
    await user.click(question.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("combobox", { name: "Campus" })).toHaveTextContent("Main Campus");
    expect(stockOf(lineOf(1, "stock item")).getByText("A4 paper (ream)")).toBeInTheDocument();

    await pick(user, "Campus", "City Campus");
    await user.click(await screen.findByRole("button", { name: "Change and remove lines" }));
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Campus" })).toHaveTextContent("City Campus");
    });
    expect(screen.queryByRole("group", { name: /stock item/ })).not.toBeInTheDocument();
    expect(lineOf(1, "asset").getByRole("textbox", { name: "Description" })).toHaveValue(
      "Dell Latitude",
    );

    orders.updatePurchaseOrder.mockResolvedValue(orderRecord());
    await user.click(save());
    await waitFor(() => {
      expect(orders.updatePurchaseOrder).toHaveBeenCalledWith(ORDER_ID, {
        campus_id: OTHER_CAMPUS_ID,
        lines: [expect.objectContaining({ item_type: "asset" })],
      });
    });
  });

  it("removes a line", async () => {
    const { user } = await renderForm(orderRecord());
    await user.click(button("Remove line 1"));

    expect(screen.queryByRole("group", { name: "Line 1: stock item" })).not.toBeInTheDocument();
    expect(lineOf(1, "asset").getByText("Line total: 450,000.00")).toBeInTheDocument();
  });

  it("shows a refused line under its input, and any other refusal above the form", async () => {
    const { user } = await renderForm(orderRecord());
    orders.updatePurchaseOrder
      .mockRejectedValueOnce(refusal("lines.1.quantity", "Order fewer."))
      .mockRejectedValueOnce(refusal("lines.0.line_total", "This line is too large."))
      .mockRejectedValueOnce(refusal("status", "Only a draft can be edited."));
    await user.type(notes(), "Soon");
    await user.click(save());
    expect(await lineOf(2, "asset").findByText("Order fewer.")).toBeInTheDocument();

    await user.click(save());
    expect(await lineOf(1, "stock item").findByText("This line is too large.")).toBeInTheDocument();

    await user.click(save());
    expect(await screen.findByText("Only a draft can be edited.")).toBeInTheDocument();
    expect(notes()).toHaveValue("Soon");
  });

  it("leads nowhere when the draft is saved after the form was closed", async () => {
    let answer: () => void = () => undefined;
    orders.createPurchaseOrder.mockReturnValue(
      new Promise((resolve) => {
        answer = () => {
          resolve(orderRecord());
        };
      }),
    );
    const { user, onSaved, unmount } = await renderForm();
    await pickSupplierAndCampus(user);
    await user.click(save());
    await waitFor(() => {
      expect(orders.createPurchaseOrder).toHaveBeenCalled();
    });
    unmount();
    answer();

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled();
    });
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("sends one request for a double submit", async () => {
    orders.updatePurchaseOrder.mockReturnValue(new Promise(() => undefined));
    const { user } = await renderForm(orderRecord());
    await user.type(notes(), "Soon");
    submitTwice(notes());

    await waitFor(() => {
      expect(orders.updatePurchaseOrder).toHaveBeenCalled();
    });
    expect(orders.updatePurchaseOrder).toHaveBeenCalledTimes(1);
  });
});

describe("editing a draft", () => {
  it("holds Save until something changes, then sends that alone", async () => {
    orders.updatePurchaseOrder.mockResolvedValue(orderRecord());
    const { user } = await renderForm(orderRecord());
    expect(save()).toBeDisabled();
    await user.type(notes(), "Soon");
    await user.click(save());

    await waitFor(() => {
      expect(orders.updatePurchaseOrder).toHaveBeenCalledWith(ORDER_ID, { notes: "Soon" });
    });
  });

  it("takes a refetched order while untouched, and keeps what was typed after", async () => {
    const { user, refetch } = await renderForm(orderRecord());
    refetch(orderRecord({ notes: "Written elsewhere" }));
    await waitFor(() => {
      expect(notes()).toHaveValue("Written elsewhere");
    });

    await user.type(notes(), ", then here");
    refetch(orderRecord({ notes: "Changed again" }));
    expect(notes()).toHaveValue("Written elsewhere, then here");
  });

  it("holds an edited form until lines saved elsewhere are loaded, and keeps the other edits", async () => {
    orders.updatePurchaseOrder.mockResolvedValue(orderRecord());
    const { user, refetch } = await renderForm(orderRecord());
    await user.type(notes(), "Soon");
    await user.click(button("Remove line 2"));
    refetch(orderRecord({ lines: [stockLine({ quantity: "50.00" }), assetLine()] }));

    expect(await screen.findByText(OUTDATED)).toBeInTheDocument();
    expect(lineOf(1, "stock item").getByRole("textbox", { name: "Quantity" })).toHaveValue("10.00");
    expect(save()).toBeDisabled();

    await user.click(button("Load the saved lines"));
    expect(screen.queryByText(OUTDATED)).not.toBeInTheDocument();
    expect(lineOf(1, "stock item").getByRole("textbox", { name: "Quantity" })).toHaveValue("50.00");
    await user.click(button("Remove line 2"));
    await user.click(save());

    await waitFor(() => {
      expect(orders.updatePurchaseOrder.mock.calls).toEqual([
        [
          ORDER_ID,
          {
            notes: "Soon",
            lines: [
              {
                item_type: "stock_item",
                stock_item_id: STOCK_ITEM_ID,
                quantity: "50.00",
                unit_price: "450.50",
              },
            ],
          },
        ],
      ]);
    });
  });

  it("loads a campus saved elsewhere with its lines, and does not send either back", async () => {
    orders.updatePurchaseOrder.mockResolvedValue(orderRecord());
    const { user, refetch } = await renderForm(orderRecord());
    await user.type(notes(), "Soon");
    refetch(
      orderRecord({
        campus_id: OTHER_CAMPUS_ID,
        campus_name: "City Campus",
        lines: [assetLine({ line_no: 1 })],
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Load the saved lines" }));

    expect(screen.getByRole("combobox", { name: "Campus" })).toHaveTextContent("City Campus");
    expect(screen.queryByRole("group", { name: /stock item/ })).not.toBeInTheDocument();
    await user.click(save());
    await waitFor(() => {
      expect(orders.updatePurchaseOrder.mock.calls).toEqual([[ORDER_ID, { notes: "Soon" }]]);
    });
  });

  it("lets an edited form save when only another field changed", async () => {
    orders.updatePurchaseOrder.mockResolvedValue(orderRecord());
    const { user, refetch } = await renderForm(orderRecord());
    await user.click(button("Remove line 1"));
    refetch(
      orderRecord({ notes: "Written elsewhere", lines: [stockLine({ id: "new" }), assetLine()] }),
    );

    expect(screen.queryByText(OUTDATED)).not.toBeInTheDocument();
    await user.click(save());
    await waitFor(() => {
      expect(orders.updatePurchaseOrder).toHaveBeenCalledWith(ORDER_ID, {
        lines: [expect.objectContaining({ item_type: "asset" })],
      });
    });
  });

  it("keeps the names of a supplier, an item and a category no list offers any more", async () => {
    await renderForm(orderRecord(), PURCHASER, () => {
      jest.mocked(Services.suppliers.fetchAllSuppliers).mockResolvedValue({
        items: [supplierRecord({ id: "other", name: "Closed Co", status: "inactive" })],
        isTruncated: true,
      });
      stockItems.fetchOrderableStockItems.mockResolvedValue(onePage([]));
      jest
        .mocked(Services.assetCategories.fetchAssetCategories)
        .mockResolvedValue({ items: [], isTruncated: false });
    });

    expect(screen.getByRole("combobox", { name: "Supplier" })).toHaveTextContent("Paper World");
    expect(stockOf(lineOf(1, "stock item")).getByText("A4 paper (ream)")).toBeInTheDocument();
    await expectChosen(lineOf(2, "asset"), "Asset category", "Computers");
  });

  it("explains a stock list the viewer may not read, and keeps the line", async () => {
    await renderForm(
      orderRecord({ lines: [stockLine(), assetLine()] }),
      PURCHASER.filter((key) => key !== "inventory.stock-item.view"),
    );

    expect(
      await lineOf(1, "stock item").findByText("You do not have access to stock items."),
    ).toBeInTheDocument();
    const line = lineOf(1, "stock item");
    expect(line.getByText("A4 paper (ream)")).toBeInTheDocument();
    expect(
      line.queryByRole("button", { name: "Choose another stock item" }),
    ).not.toBeInTheDocument();
    expect(button("Add stock item")).toBeDisabled();
    expect(stockItems.fetchOrderableStockItems).not.toHaveBeenCalled();
  });
});

describe("the expense category", () => {
  const WITH_FINANCE: PermissionKey[] = [...PURCHASER, "fees.expense.view"];

  it("is chosen from finance's list and may be left out", async () => {
    orders.updatePurchaseOrder.mockResolvedValue(orderRecord());
    const { user } = await renderForm(orderRecord(), WITH_FINANCE);
    await screen.findByRole("combobox", { name: "Expense category" });
    await pick(user, "Expense category", "5100 Supplies");
    await user.click(save());

    await waitFor(() => {
      expect(orders.updatePurchaseOrder).toHaveBeenCalledWith(ORDER_ID, {
        expense_category_id: EXPENSE_CATEGORY_ID,
      });
    });
  });

  it("says why it cannot be chosen", async () => {
    await renderForm(orderRecord());
    expect(
      await screen.findByText(/You do not have access to finance's expense categories/),
    ).toBeInTheDocument();
  });

  it("is not asked for while finance is off", async () => {
    await renderForm(orderRecord(), WITH_FINANCE, () => {
      jest
        .mocked(Services.expenseCategories.fetchExpenseCategoryOptions)
        .mockRejectedValue(financeOff());
    });
    expect(await screen.findByText(/Fees and finance is off for your school/)).toBeInTheDocument();
  });
});
