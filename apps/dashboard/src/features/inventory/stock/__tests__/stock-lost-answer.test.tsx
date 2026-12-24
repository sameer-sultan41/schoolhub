import { ApiError } from "@schoolhub/api-client";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { refusal } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockMovementRecord } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  STOCK_ITEM_ID,
  stockItemRecord,
} from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import { movementRecord } from "@/services/modules/inventory/stock-movements/__tests__/stock-movements-fixtures";
import { pick } from "@/test-fixtures/list-screen";
import { renderWithClient, setUrl } from "@/test-utils";

import { StockItemPage } from "../stock-item-page";
import { KEEPER, lostAnswer, stubStockReads } from "./stock-support";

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

const LOST = "We could not reach the server. Check your connection.";
const button = (name: string) => screen.getByRole("button", { name });
const quantity = () => screen.getByRole("textbox", { name: "Quantity" });

/** The item page, from which the server takes 30 of the 40.5 without its answer arriving. */
async function openPage() {
  stubStockReads(KEEPER);
  stockItems.fetchStockItem.mockReset().mockResolvedValue(stockItemRecord());
  movements.fetchStockMovementPage.mockReset().mockResolvedValue(onePage([]));
  movements.recordStockMovement.mockReset();
  movements.transferStock.mockReset();
  const { queryClient } = renderWithClient(<StockItemPage itemId={STOCK_ITEM_ID} />);
  await screen.findByText("No stock has moved yet.");
  await screen.findByRole("button", { name: "Issue" });
  return { user: userEvent.setup(), queryClient };
}

/** From here on the reads show that the 30 did leave. */
function stockHasMoved() {
  stockItems.fetchStockItem.mockResolvedValue(stockItemRecord({ current_quantity: "10.50" }));
  movements.fetchStockMovementPage.mockResolvedValue(
    onePage([movementRecord({ quantity_delta: "-30.00", balance_after: "10.50" })]),
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  setUrl(`/inventory/stock/${STOCK_ITEM_ID}`);
});

describe("a stock movement whose answer was lost", () => {
  it.each([
    ["Issue", lostAnswer()],
    ["Return", lostAnswer()],
    ["Transfer", lostAnswer()],
    ["Issue", new ApiError({ code: "server_error", message: "", status: 500, url: "/" })],
  ])("%s: re-reads the balance and the ledger once the dialog is closed", async (action, error) => {
    const { user } = await openPage();
    movements.recordStockMovement.mockRejectedValue(error);
    movements.transferStock.mockRejectedValue(error);
    await user.click(button(action));
    if (action === "Transfer") {
      await screen.findByRole("combobox", { name: "Transfer to" });
      await pick(user, "Transfer to", "City Campus (3 ream there)");
    }
    await user.type(quantity(), "30");
    stockHasMoved();
    await user.click(button(action));
    await screen.findByRole("alert");
    expect(stockItems.fetchStockItem).toHaveBeenCalledTimes(1);
    expect(movements.fetchStockMovementPage).toHaveBeenCalledTimes(1);

    await user.click(button("Cancel"));

    expect(await screen.findByRole("cell", { name: "-30" })).toBeInTheDocument();
    expect(screen.getByText("10.5 ream")).toBeInTheDocument();
    expect(stockItems.fetchStockItem).toHaveBeenCalledTimes(2);
    expect(movements.fetchStockMovementPage).toHaveBeenCalledTimes(2);
  });

  it("re-reads when the answer is lost after the dialog was closed", async () => {
    let lose: (error: Error) => void = () => undefined;
    const { user } = await openPage();
    movements.recordStockMovement.mockReturnValue(
      new Promise<StockMovementRecord>((_resolve, reject) => {
        lose = reject;
      }),
    );
    await user.click(button("Issue"));
    await user.type(quantity(), "30");
    await user.click(button("Issue"));
    await waitFor(() => {
      expect(movements.recordStockMovement).toHaveBeenCalled();
    });
    await user.click(button("Cancel"));
    stockHasMoved();
    lose(lostAnswer());

    expect(await screen.findByText("10.5 ream")).toBeInTheDocument();
  });

  it("re-reads when the form was edited before the answer was lost", async () => {
    let lose: (error: Error) => void = () => undefined;
    const { user } = await openPage();
    movements.recordStockMovement.mockReturnValue(
      new Promise<StockMovementRecord>((_resolve, reject) => {
        lose = reject;
      }),
    );
    await user.click(button("Issue"));
    await user.type(quantity(), "3");
    // Submitted from the field, so that it can be edited while the request is out.
    await user.type(quantity(), "0{Enter}");
    await waitFor(() => {
      expect(movements.recordStockMovement).toHaveBeenCalled();
    });
    await user.type(quantity(), ".5");
    stockHasMoved();
    lose(lostAnswer());

    expect(await screen.findByText("10.5 ream in stock.")).toBeInTheDocument();
  });

  it("lets the same issue be retried after a refetch lowered the balance", async () => {
    const { user, queryClient } = await openPage();
    movements.recordStockMovement
      .mockRejectedValueOnce(lostAnswer())
      .mockResolvedValue(movementRecord());
    await user.click(button("Issue"));
    await user.type(quantity(), "30");
    await user.click(button("Issue"));
    await screen.findByText(LOST);
    stockHasMoved();
    // What a reconnect does.
    await act(() => queryClient.refetchQueries());
    expect(await screen.findByText("10.5 ream in stock.")).toBeInTheDocument();

    await user.click(button("Issue"));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const keys = movements.recordStockMovement.mock.calls.map(([, key]) => key);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it("re-reads and checks the new balance once the form is changed", async () => {
    const { user } = await openPage();
    movements.recordStockMovement.mockRejectedValueOnce(lostAnswer());
    await user.click(button("Issue"));
    await user.type(quantity(), "30");
    await user.click(button("Issue"));
    await screen.findByText(LOST);
    stockHasMoved();

    await user.clear(quantity());
    await user.type(quantity(), "20");
    expect(await screen.findByText("10.5 ream in stock.")).toBeInTheDocument();
    await user.click(button("Issue"));

    await waitFor(() => {
      expect(quantity()).toHaveAccessibleDescription("Only 10.5 ream in stock.");
    });
    expect(movements.recordStockMovement).toHaveBeenCalledTimes(1);
  });

  it("checks the new balance once the retry is refused", async () => {
    const { user } = await openPage();
    movements.recordStockMovement
      .mockRejectedValueOnce(lostAnswer())
      .mockRejectedValue(refusal("quantity", "Only 10.50 ream in stock."));
    await user.click(button("Issue"));
    await user.type(quantity(), "30");
    await user.click(button("Issue"));
    await screen.findByText(LOST);
    stockHasMoved();
    await user.click(button("Issue"));
    expect(await screen.findByText("Only 10.50 ream in stock.")).toBeInTheDocument();
    expect(await screen.findByText("10.5 ream in stock.")).toBeInTheDocument();

    await user.click(button("Issue"));

    await waitFor(() => {
      expect(quantity()).toHaveAccessibleDescription("Only 10.5 ream in stock.");
    });
    expect(movements.recordStockMovement).toHaveBeenCalledTimes(2);
  });

  it("re-reads nothing when a dialog is closed without sending", async () => {
    const { user } = await openPage();
    await user.click(button("Issue"));
    await user.type(quantity(), "30");
    await user.click(button("Cancel"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(stockItems.fetchStockItem).toHaveBeenCalledTimes(1);
  });
});
