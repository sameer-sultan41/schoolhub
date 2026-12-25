import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { PermissionKey } from "@schoolhub/types";

import { KEEPER, stubStockReads } from "@/features/inventory/__tests__/stock-support";
import { refusal, submitTwice } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type AdjustableStockItem } from "@/services";
import {
  ADJUSTED_ITEM_ID,
  adjustmentRecord,
  CHALK_ITEM,
} from "@/services/modules/inventory/stock-adjustments/__tests__/stock-adjustments-fixtures";
import { pick } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { AdjustStockDialog } from "../adjust-stock-dialog";
import { AdjustmentsToolbar } from "../adjustments-toolbar";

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

const adjustments = jest.mocked(Services.stockAdjustments);
const onOpenChange = jest.fn();
type User = ReturnType<typeof userEvent.setup>;

function renderDialog(item?: AdjustableStockItem, permissions: PermissionKey[] = KEEPER) {
  stubStockReads(permissions);
  adjustments.createAdjustment.mockResolvedValue(adjustmentRecord());
  renderWithProviders(
    <>
      <AdjustStockDialog item={item} onOpenChange={onOpenChange} />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

const press = async (user: User, name: string | RegExp) => {
  await user.click(await screen.findByRole("button", { name }));
};
async function fill(user: User, change: string, quantity: string) {
  await pick(user, "What to do", change);
  await user.type(screen.getByRole("textbox", { name: "Quantity (box)" }), quantity);
  await user.type(screen.getByRole("textbox", { name: "Reason" }), "Water damage");
}

beforeEach(() => {
  jest.clearAllMocks();
  setUrl("/inventory/adjustments");
});

describe("adjust or write off", () => {
  it.each([
    ["Write off", "write_off", "-3.50", "16.5"],
    ["Decrease the stock", "adjustment", "-3.50", "16.5"],
    ["Increase the stock", "adjustment", "3.50", "23.5"],
  ])("%s takes a positive amount and sends it as %s %s", async (change, kind, delta, after) => {
    const user = renderDialog(CHALK_ITEM);
    expect(await screen.findByText("In stock now: 20 box.")).toBeInTheDocument();
    await fill(user, change, "3.5");
    expect(
      screen.getByText(`In stock now: 20 box. After approval: ${after} box.`),
    ).toBeInTheDocument();
    await press(user, "Send for approval");

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Sent for approval.");
    });
    expect(adjustments.createAdjustment).toHaveBeenCalledWith({
      stock_item_id: ADJUSTED_ITEM_ID,
      kind,
      quantity_delta: delta,
      reason: "Water damage",
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("names the given item and offers no other", async () => {
    renderDialog(CHALK_ITEM);

    expect(
      await screen.findByRole("heading", { name: "Adjust or write off Chalk" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose an item" })).not.toBeInTheDocument();
  });

  it("picks an item from the stock, and lets it go again", async () => {
    const user = renderDialog();
    await screen.findByText(USER_LOADED);
    await press(user, "Choose an item");
    await press(user, /^Chalk.*Main Campus · CHK-1 · 20 box$/);
    expect(await screen.findByText("Kept at Main Campus.")).toBeInTheDocument();
    expect(await screen.findByText("In stock now: 20 box.")).toBeInTheDocument();
    await fill(user, "Write off", "1");

    await press(user, /Remove Chalk/);
    await press(user, "Send for approval");
    expect(await screen.findByText("Choose an item.")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Item" })).toHaveAccessibleDescription(
      "Choose an item.",
    );
    expect(adjustments.createAdjustment).not.toHaveBeenCalled();
  });

  it("leaves the campus out for a viewer who cannot read campuses", async () => {
    const user = renderDialog(
      undefined,
      KEEPER.filter((key) => key !== "school.campus.view"),
    );
    await screen.findByText(USER_LOADED);
    await press(user, "Choose an item");
    await press(user, /^Chalk\s*CHK-1 · 20 box$/);

    expect(await screen.findByText("In stock now: 20 box.")).toBeInTheDocument();
    expect(screen.queryByText(/^Kept at/)).not.toBeInTheDocument();
  });

  it("explains a stock list the viewer cannot read and holds the submit", async () => {
    renderDialog(undefined, ["inventory.stock-movement.adjust"]);

    expect(await screen.findByText("You do not have access to stock items.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send for approval" })).toBeDisabled();
  });

  it("refuses a signed, zero or missing amount and a blank reason", async () => {
    const user = renderDialog(CHALK_ITEM);
    await press(user, "Send for approval");
    expect(await screen.findAllByText("This field is required.")).toHaveLength(2);

    await user.type(screen.getByRole("textbox", { name: "Quantity (box)" }), "-3");
    await press(user, "Send for approval");
    expect(
      await screen.findByText("Enter a quantity above 0, with up to 2 decimals."),
    ).toBeInTheDocument();
    expect(adjustments.createAdjustment).not.toHaveBeenCalled();
  });

  it("keeps what was typed when the save is refused, the reason under the quantity", async () => {
    const user = renderDialog(CHALK_ITEM);
    adjustments.createAdjustment.mockRejectedValue(
      refusal("quantity_delta", "Only 2.00 in stock."),
    );
    await fill(user, "Write off", "3");
    await press(user, "Send for approval");

    await screen.findByText("Only 2.00 in stock.");
    const quantity = screen.getByRole("textbox", { name: "Quantity (box)" });
    expect(quantity).toHaveAccessibleDescription("Only 2.00 in stock.");
    expect(quantity).toHaveValue("3");
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("shows what is wrong with a given item as the form's own message", async () => {
    const user = renderDialog(CHALK_ITEM);
    adjustments.createAdjustment.mockRejectedValue(
      refusal("stock_item_id", "This item is no longer stocked."),
    );
    await fill(user, "Write off", "3");
    await press(user, "Send for approval");

    expect(await screen.findByText("This item is no longer stocked.")).toBeInTheDocument();
  });

  it("sends one adjustment for a double submit", async () => {
    const user = renderDialog(CHALK_ITEM);
    await fill(user, "Write off", "3");
    submitTwice(screen.getByRole("textbox", { name: "Reason" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled();
    });
    expect(adjustments.createAdjustment).toHaveBeenCalledTimes(1);
  });
});

describe("adjustments toolbar", () => {
  async function renderToolbar(permissions: PermissionKey[]) {
    stubStockReads(permissions);
    renderWithProviders(
      <>
        <AdjustmentsToolbar />
        <UserLoaded />
      </>,
    );
    await screen.findByText(USER_LOADED);
    return userEvent.setup();
  }

  it("opens the dialog for the adjust key", async () => {
    const user = await renderToolbar(KEEPER);
    await press(user, "Adjust or write off");

    expect(
      await screen.findByRole("heading", { name: "Adjust or write off stock" }),
    ).toBeInTheDocument();
  });

  it("offers nothing without it", async () => {
    await renderToolbar(["inventory.stock-adjustment.view"]);

    expect(screen.queryByRole("button", { name: "Adjust or write off" })).not.toBeInTheDocument();
  });
});
