import { ApiError } from "@schoolhub/api-client";
import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { refusal } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockItemRecord, type StockMovementRecord } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  STOCK_ITEM_ID,
  stockItemRecord,
} from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import { movementRecord } from "@/services/modules/inventory/stock-movements/__tests__/stock-movements-fixtures";
import { deferred } from "@/services/modules/promotions/__tests__/promotions-fixtures";
import { pick } from "@/test-fixtures/list-screen";
import { renderWithClient, setUrl } from "@/test-utils";

import { StockItemPage } from "../stock-item-page";
import { stockItemQuery } from "../use-balance-check";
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
const NOT_REFRESHED =
  "The stock item could not be read again, so the balance shown may be out of date.";
const button = (name: string) => screen.getByRole("button", { name });
const quantity = () => screen.getByRole("textbox", { name: "Quantity" });
/** The dialog after a lost answer. */
const unanswered = () => screen.findByText(/^No answer came back, so this stock may already/);
type User = ReturnType<typeof userEvent.setup>;

/** Opens `action`'s dialog and asks for `amount`, going to the only other campus for a transfer. */
async function fill(user: User, action: string, amount: string) {
  await user.click(await screen.findByRole("button", { name: action }));
  if (action === "Transfer") {
    await screen.findByRole("combobox", { name: "Transfer to" });
    await pick(user, "Transfer to", "City Campus (3 ream there)");
  }
  await user.type(quantity(), amount);
}

/** The item page, from which the server takes 30 of the 40.5 without its answer arriving. */
async function openPage() {
  stubStockReads(KEEPER);
  stockItems.fetchStockItem.mockReset().mockResolvedValue(stockItemRecord());
  movements.fetchStockMovementPage.mockReset().mockResolvedValue(onePage([]));
  movements.recordStockMovement.mockReset();
  movements.transferStock.mockReset();
  stockItems.updateStockItem.mockReset();
  const { queryClient, unmount } = renderWithClient(<StockItemPage itemId={STOCK_ITEM_ID} />);
  await screen.findByText("No stock has moved yet.");
  await screen.findByRole("button", { name: "Issue" });
  return { user: userEvent.setup(), queryClient, unmount };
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

afterEach(() => {
  onlineManager.setOnline(true);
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
    await fill(user, action, "30");
    stockHasMoved();
    await user.click(button(action));
    await unanswered();
    // The page's read and the one the dialog made as it opened.
    expect(stockItems.fetchStockItem).toHaveBeenCalledTimes(2);
    expect(movements.fetchStockMovementPage).toHaveBeenCalledTimes(1);

    await user.click(button("Cancel"));

    expect(await screen.findByRole("cell", { name: "-30" })).toBeInTheDocument();
    expect(screen.getByText("10.5 ream")).toBeInTheDocument();
    expect(stockItems.fetchStockItem).toHaveBeenCalledTimes(3);
    expect(movements.fetchStockMovementPage).toHaveBeenCalledTimes(2);
  });

  it("reads the item again when the answer is lost after the page was left", async () => {
    let lose: (error: Error) => void = () => undefined;
    const { user, queryClient, unmount } = await openPage();
    movements.recordStockMovement.mockReturnValue(
      new Promise<StockMovementRecord>((_resolve, reject) => {
        lose = reject;
      }),
    );
    await fill(user, "Issue", "30");
    await user.click(button("Issue"));
    await waitFor(() => {
      expect(movements.recordStockMovement).toHaveBeenCalled();
    });
    unmount();
    // Read by another screen meanwhile, before the server took the stock.
    const { queryKey } = stockItemQuery(STOCK_ITEM_ID);
    queryClient.setQueryData(queryKey, stockItemRecord());
    expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(false);
    lose(lostAnswer());

    await waitFor(() => {
      expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);
    });
  });

  it("says that the old balance is on screen when the re-read fails too", async () => {
    const { user } = await openPage();
    movements.recordStockMovement.mockRejectedValue(lostAnswer());
    await user.click(button("Issue"));
    await user.type(quantity(), "30");
    await user.click(button("Issue"));
    await screen.findByText(LOST);
    stockItems.fetchStockItem.mockRejectedValue(lostAnswer());
    await user.click(button("Cancel"));

    expect(await screen.findByText(NOT_REFRESHED)).toBeInTheDocument();
    expect(screen.getByText("40.5 ream")).toBeInTheDocument();

    stockHasMoved();
    await user.click(button("Try again"));

    expect(await screen.findByText("10.5 ream")).toBeInTheDocument();
    expect(screen.queryByText(NOT_REFRESHED)).not.toBeInTheDocument();
  });

  it.each(["Issue", "Return", "Transfer"])(
    "%s: takes no edit and no close while it is out, and is retried as it was sent",
    async (action) => {
      const send = action === "Transfer" ? movements.transferStock : movements.recordStockMovement;
      let lose: (error: Error) => void = () => undefined;
      const { user } = await openPage();
      send.mockReturnValueOnce(
        new Promise<never>((_resolve, reject) => {
          lose = reject;
        }),
      );
      await fill(user, action, "30");
      await user.click(button(action));
      await waitFor(() => {
        expect(send).toHaveBeenCalled();
      });
      expect(button("Cancel")).toBeDisabled();
      await user.keyboard("{Escape}");
      await user.type(quantity(), ".5");
      expect(quantity()).toHaveValue("30");
      if (action === "Transfer") {
        expect(screen.getByRole("combobox", { name: "Transfer to" })).toBeDisabled();
        expect(screen.getByRole("textbox", { name: "Reason" })).toHaveAttribute("readonly");
      } else {
        expect(button("Choose a staff member")).toBeDisabled();
        expect(screen.getByRole("textbox", { name: "Reference" })).toHaveAttribute("readonly");
      }
      lose(lostAnswer());
      await unanswered();
      await user.type(quantity(), ".5");
      expect(quantity()).toHaveValue("30");
      send.mockRejectedValue(refusal("quantity", "Refused."));

      await user.click(button("Try again"));

      expect(await screen.findByText("Refused.")).toBeInTheDocument();
      const [first, second] = send.mock.calls;
      expect(second).toEqual(first);
    },
  );

  it.each(["Issue", "Return", "Transfer"])(
    "%s: a retry while offline ends unanswered too, and can be closed",
    async (action) => {
      const send = action === "Transfer" ? movements.transferStock : movements.recordStockMovement;
      const { user } = await openPage();
      send.mockRejectedValue(lostAnswer());
      await fill(user, action, "30");
      await user.click(button(action));
      await unanswered();
      onlineManager.setOnline(false);
      await user.click(button("Try again"));

      await waitFor(() => {
        expect(send).toHaveBeenCalledTimes(2);
      });
      const [first, second] = send.mock.calls;
      expect(second).toEqual(first);
      expect(await unanswered()).toBeInTheDocument();
      await waitFor(() => {
        expect(button("Cancel")).toBeEnabled();
      });
      await user.click(button("Cancel"));
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
    },
  );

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

    await user.click(button("Try again"));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const keys = movements.recordStockMovement.mock.calls.map(([, key]) => key);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it.each(["Issue", "Transfer"])(
    "%s: opened again, sends nothing until the balance was read",
    async (action) => {
      const send = action === "Transfer" ? movements.transferStock : movements.recordStockMovement;
      const { user } = await openPage();
      send.mockRejectedValue(lostAnswer());
      await fill(user, action, "30");
      await user.click(button(action));
      await unanswered();
      const read = deferred<StockItemRecord>();
      stockItems.fetchStockItem.mockReturnValue(read.promise);
      await user.click(button("Cancel"));

      await fill(user, action, "20");
      expect(screen.getByText("Checking what is in stock…")).toBeInTheDocument();
      expect(button(action)).toBeDisabled();
      read.resolve(stockItemRecord({ current_quantity: "10.50" }));
      expect(await screen.findByText("10.5 ream in stock.")).toBeInTheDocument();
      await user.click(button(action));

      await waitFor(() => {
        expect(quantity()).toHaveAccessibleDescription("Only 10.5 ream in stock.");
      });
      expect(send).toHaveBeenCalledTimes(1);
    },
  );

  it("opened again, sends nothing when the balance could not be read", async () => {
    const { user } = await openPage();
    movements.recordStockMovement.mockRejectedValue(lostAnswer());
    await fill(user, "Issue", "30");
    await user.click(button("Issue"));
    await unanswered();
    stockItems.fetchStockItem.mockRejectedValue(lostAnswer());
    await user.click(button("Cancel"));
    await fill(user, "Issue", "20");
    const dialog = within(screen.getByRole("dialog", { name: "Issue A4 paper" }));
    // The page behind it says so too.
    expect(await dialog.findByText(NOT_REFRESHED)).toBeInTheDocument();
    expect(button("Issue")).toBeDisabled();

    stockHasMoved();
    await user.click(button("Try again"));

    expect(await screen.findByText("10.5 ream in stock.")).toBeInTheDocument();
    expect(button("Issue")).toBeEnabled();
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
    await user.click(button("Try again"));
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
    await fill(user, "Issue", "30");
    await screen.findByText("40.5 ream in stock.");
    await user.click(button("Cancel"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(stockItems.fetchStockItem).toHaveBeenCalledTimes(2);
    expect(movements.fetchStockMovementPage).toHaveBeenCalledTimes(1);
  });
});

describe("a save answered after its dialog was closed", () => {
  it("leaves an Issue dialog opened since on screen", async () => {
    const answer = deferred<StockItemRecord>();
    const { user } = await openPage();
    stockItems.updateStockItem.mockReturnValue(answer.promise);
    await user.click(button("Edit"));
    await user.type(await screen.findByRole("textbox", { name: "Name" }), " 80g");
    await user.click(button("Save"));
    await waitFor(() => {
      expect(stockItems.updateStockItem).toHaveBeenCalled();
    });
    await user.click(button("Cancel"));
    await fill(user, "Issue", "2");
    answer.resolve(stockItemRecord({ name: "A4 paper 80g" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("A4 paper 80g saved.");
    });
    expect(screen.getByRole("dialog", { name: "Issue A4 paper" })).toBeInTheDocument();
    expect(quantity()).toHaveValue("2");
  });
});
