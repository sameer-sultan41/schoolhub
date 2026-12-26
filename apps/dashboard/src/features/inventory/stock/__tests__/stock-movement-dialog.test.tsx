import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { refusal, submitTwice } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type RecordableMovementType, type StockMovementRecord } from "@/services";
import { STAFF_ID } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  STOCK_ITEM_ID,
  stockItemRecord,
} from "@/services/modules/inventory/stock-items/__tests__/stock-items-fixtures";
import { movementRecord } from "@/services/modules/inventory/stock-movements/__tests__/stock-movements-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders } from "@/test-utils";

import { StockMovementDialog } from "../stock-movement-dialog";
import { KEEPER, lostAnswer, stubStockReads, without } from "./stock-support";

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

const record = jest.mocked(Services.stockMovements).recordStockMovement;
const onOpenChange = jest.fn();

function renderDialog(type: RecordableMovementType = "issue_out", permissions = KEEPER) {
  stubStockReads(permissions);
  record.mockReset().mockResolvedValue(movementRecord({ movement_type: type }));
  renderWithProviders(
    <>
      <StockMovementDialog type={type} item={stockItemRecord()} onOpenChange={onOpenChange} />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

const quantity = () => screen.getByRole("textbox", { name: "Quantity" });
const submit = (name = "Issue") => screen.getByRole("button", { name });
/** The idempotency keys sent, in order. */
const sentKeys = () => record.mock.calls.map(([, key]) => key);

beforeEach(() => {
  jest.clearAllMocks();
});

describe("issuing stock", () => {
  it("issue form blocks a quantity above the balance", async () => {
    const user = renderDialog();
    expect(await screen.findByText("40.5 ream in stock.")).toBeInTheDocument();

    await user.type(quantity(), "40.51");
    await user.click(submit());
    await waitFor(() => {
      expect(quantity()).toHaveAccessibleDescription("Only 40.5 ream in stock.");
    });
    expect(record).not.toHaveBeenCalled();

    await user.clear(quantity());
    await user.type(quantity(), "40.5");
    await user.click(submit());
    await waitFor(() => {
      expect(record).toHaveBeenCalledTimes(1);
    });
  });

  it("sends who received it and the reference, and says what was issued", async () => {
    const user = renderDialog();
    await user.type(quantity(), "5");
    await user.click(await screen.findByRole("button", { name: "Choose a staff member" }));
    await user.click(await screen.findByRole("button", { name: /Ayesha Khan/ }));
    await user.type(screen.getByRole("textbox", { name: "Reference" }), "Exam week");
    await user.click(submit());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(record).toHaveBeenCalledWith(
      {
        stock_item_id: STOCK_ITEM_ID,
        movement_type: "issue_out",
        quantity: "5",
        issued_to_staff_id: STAFF_ID,
        reference: "Exam week",
      },
      expect.stringMatching(/^[0-9a-f-]{36}$/),
    );
    expect(toast.success).toHaveBeenCalledWith("5 ream issued.");
  });

  it("a retry after a network error reuses the idempotency key", async () => {
    const user = renderDialog();
    record.mockRejectedValueOnce(lostAnswer());
    await user.type(quantity(), "5");
    await user.click(submit());
    expect(
      await screen.findByText("We could not reach the server. Check your connection."),
    ).toBeInTheDocument();
    expect(quantity()).toHaveValue("5");

    await user.click(submit("Try again"));

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(sentKeys()).toHaveLength(2);
    expect(sentKeys()[1]).toBe(sentKeys()[0]);
  });

  it("an issue changed after a refusal uses a new key", async () => {
    const user = renderDialog();
    record.mockRejectedValueOnce(refusal("quantity", "Only 4.00 ream in stock."));
    await user.type(quantity(), "5");
    await user.click(submit());
    await screen.findByText("Only 4.00 ream in stock.");

    await user.clear(quantity());
    await user.type(quantity(), "4");
    await user.click(submit());

    await waitFor(() => {
      expect(record).toHaveBeenCalledTimes(2);
    });
    expect(record.mock.calls[1]?.[0].quantity).toBe("4");
    expect(sentKeys()[1]).not.toBe(sentKeys()[0]);
  });

  it("sends one request for a double submit", async () => {
    let finish: (movement: StockMovementRecord) => void = () => undefined;
    const user = renderDialog();
    record.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await user.type(quantity(), "5");
    submitTwice(quantity());
    await waitFor(() => {
      expect(record).toHaveBeenCalled();
    });
    finish(movementRecord());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("shows a refused staff member under the staff picker", async () => {
    const issue = "This staff member has left.";
    const user = renderDialog();
    record.mockRejectedValue(refusal("issued_to_staff_id", issue));
    await user.type(quantity(), "5");
    await user.click(submit());

    await waitFor(() => {
      expect(
        screen.getByRole("group", { name: "Issued to (optional)" }),
      ).toHaveAccessibleDescription(issue);
    });
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("still issues for a viewer who cannot read the staff list, naming no one", async () => {
    const user = renderDialog("issue_out", without(KEEPER, "staff.staff.view"));
    await screen.findByText(USER_LOADED);
    await user.type(quantity(), "5");
    expect(screen.getByText("You do not have access to the staff list.")).toBeInTheDocument();
    await user.click(submit());

    await waitFor(() => {
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({ issued_to_staff_id: null }),
        expect.any(String),
      );
    });
  });
});

describe("taking stock back", () => {
  it("is not limited by the balance", async () => {
    const user = renderDialog("return_in");
    await user.type(quantity(), "100");
    await user.click(submit("Return"));

    await waitFor(() => {
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({ movement_type: "return_in", quantity: "100" }),
        expect.any(String),
      );
    });
  });

  it.each<[RecordableMovementType, boolean]>([
    ["issue_out", false],
    ["return_in", true],
  ])("%s lists a staff member who has left: %s", async (type, isListed) => {
    const user = renderDialog(type);
    await user.click(await screen.findByRole("button", { name: "Choose a staff member" }));
    await screen.findByRole("button", { name: /Ayesha Khan/ });

    expect(screen.queryByRole("button", { name: /Bilal Khan/ }) !== null).toBe(isListed);
  });
});
