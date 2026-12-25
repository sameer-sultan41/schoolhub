import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  refusal,
  schoolToday,
  submitTwice,
} from "@/features/inventory/assets/__tests__/assets-support";
import { queryKeys } from "@/lib/query-client";
import { Services, type PurchaseOrderRecord } from "@/services";
import {
  ASSET_LINE_ID,
  assetLine,
  ORDER_ID,
  ORDER_VERSION,
  orderRecord,
  receiptRecord,
  STOCK_LINE_ID,
  stockLine,
} from "@/services/modules/inventory/purchase-orders/__tests__/purchase-orders-fixtures";
import { renderWithClient, setUrl } from "@/test-utils";

import { ReceiveOrderDialog } from "../receive-order-dialog";
import { useReceiveOutcome } from "../use-receive-outcome";
import { PURCHASER, stubOrderReads } from "./purchase-orders-support";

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

const orders = jest.mocked(Services.purchaseOrders);

/** Eight of ten reams are in; the laptops are still to come. */
const PARTLY = orderRecord({
  status: "partially_received",
  order_date: "2026-01-10",
  lines: [stockLine({ received_quantity: "8.00" }), assetLine()],
});

/** The dialog as the order page mounts it, over the page's own `useReceiveOutcome`. */
function LiveDialog({
  order,
  onOpenChange,
}: {
  order: PurchaseOrderRecord;
  onOpenChange: (open: boolean) => void;
}) {
  const outcome = useReceiveOutcome(order.id);
  return <ReceiveOrderDialog order={order} outcome={outcome} onOpenChange={onOpenChange} />;
}

async function renderReceive(order: PurchaseOrderRecord = PARTLY) {
  const onOpenChange = jest.fn();
  stubOrderReads(PURCHASER);
  const dialog = (live: PurchaseOrderRecord) => (
    <LiveDialog order={live} onOpenChange={onOpenChange} />
  );
  const { rerender, queryClient } = renderWithClient(dialog(order));
  const invalidate = jest.spyOn(queryClient, "invalidateQueries");
  await waitFor(() => {
    expect(screen.getByLabelText("Received on")).toHaveValue(schoolToday());
  });
  return {
    user: userEvent.setup(),
    onOpenChange,
    invalidate,
    refetch: (live: PurchaseOrderRecord) => {
      rerender(dialog(live));
    },
  };
}

const field = (name: string) => screen.getByRole("textbox", { name });
const receive = () => screen.getByRole("button", { name: "Receive" });
/** The idempotency key of each request sent so far. */
const keys = () => orders.receivePurchaseOrder.mock.calls.map((call) => call[2]);

beforeEach(() => {
  jest.clearAllMocks();
  setUrl(`/inventory/purchase-orders/${ORDER_ID}`);
});

describe("receiving goods", () => {
  it("receive form defaults to the remaining quantity", async () => {
    orders.receivePurchaseOrder.mockResolvedValue(receiptRecord());
    const { user, onOpenChange } = await renderReceive();
    expect(field("A4 paper")).toHaveValue("2.00");
    expect(field("A4 paper")).toHaveAccessibleDescription("2 ream still to come.");
    expect(field("Dell Latitude")).toHaveValue("3");
    await user.type(field("Delivery note number"), "DN-78");
    await user.click(receive());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(orders.receivePurchaseOrder).toHaveBeenCalledWith(
      ORDER_ID,
      {
        updated_at: ORDER_VERSION,
        received_on: schoolToday(),
        delivery_note_no: "DN-78",
        lines: [
          { id: STOCK_LINE_ID, quantity: "2.00" },
          { id: ASSET_LINE_ID, quantity: "3.00" },
        ],
      },
      expect.any(String),
    );
  });

  it("leaves out a line that did not arrive", async () => {
    orders.receivePurchaseOrder.mockResolvedValue(receiptRecord());
    const { user } = await renderReceive();
    await user.clear(field("A4 paper"));
    await user.click(receive());

    await waitFor(() => {
      expect(orders.receivePurchaseOrder.mock.calls[0]?.[1].lines).toEqual([
        { id: ASSET_LINE_ID, quantity: "3.00" },
      ]);
    });
  });

  it("refuses more than is owed and part of an asset, before asking the server", async () => {
    const { user } = await renderReceive();
    await user.clear(field("A4 paper"));
    await user.type(field("A4 paper"), "2.01");
    await user.clear(field("Dell Latitude"));
    await user.type(field("Dell Latitude"), "1.5");
    await user.click(receive());

    expect(await screen.findByText("This is more than is still to come.")).toBeInTheDocument();
    expect(screen.getByText("Enter a whole number.")).toBeInTheDocument();
    expect(orders.receivePurchaseOrder).not.toHaveBeenCalled();
  });

  it("explains the limit of 500 assets", async () => {
    const { user } = await renderReceive(
      orderRecord({
        ...PARTLY,
        lines: [1, 2, 3].map((number) =>
          assetLine({
            id: `line-${number}`,
            line_no: number,
            description: `Chair ${number}`,
            quantity: "200.00",
          }),
        ),
      }),
    );
    await user.click(receive());

    expect(
      await screen.findByText(
        "One receipt registers at most 500 assets. Receive the rest in another receipt.",
      ),
    ).toBeInTheDocument();
    expect(orders.receivePurchaseOrder).not.toHaveBeenCalled();
  });

  it("retries under the same key, and a changed receipt under a new one", async () => {
    orders.receivePurchaseOrder.mockRejectedValue(new Error("timeout"));
    const { user } = await renderReceive();
    await user.click(receive());
    await waitFor(() => {
      expect(keys()).toHaveLength(1);
    });
    await waitFor(() => {
      expect(receive()).toBeEnabled();
    });
    await user.click(receive());
    await waitFor(() => {
      expect(keys()).toHaveLength(2);
    });
    await waitFor(() => {
      expect(receive()).toBeEnabled();
    });
    await user.type(field("Delivery note number"), "DN-78");
    await waitFor(() => {
      expect(receive()).toBeEnabled();
    });
    await user.click(receive());
    await waitFor(() => {
      expect(keys()).toHaveLength(3);
    });

    const [first, second, third] = keys();
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it("follows another delivery while untouched, and never after a try", async () => {
    orders.receivePurchaseOrder.mockRejectedValue(new Error("timeout"));
    const { user, refetch } = await renderReceive();
    refetch({ ...PARTLY, lines: [stockLine({ received_quantity: "9.00" }), assetLine()] });
    await waitFor(() => {
      expect(field("A4 paper")).toHaveValue("1.00");
    });
    await user.click(receive());
    await waitFor(() => {
      expect(keys()).toHaveLength(1);
    });

    refetch({ ...PARTLY, lines: [stockLine({ received_quantity: "9.50" }), assetLine()] });
    expect(field("A4 paper")).toHaveValue("1.00");
    expect(field("A4 paper")).toHaveAccessibleDescription(/0\.5 ream still to come\./);
    await waitFor(() => {
      expect(receive()).toBeEnabled();
    });
    await user.click(receive());
    await waitFor(() => {
      expect(keys()).toHaveLength(2);
    });
    expect(keys()[1]).toBe(keys()[0]);
  });

  it("reads the order again when closed after a lost answer, and not when nothing was tried", async () => {
    let lose: (error: Error) => void = () => undefined;
    orders.receivePurchaseOrder.mockReturnValue(
      new Promise((_resolve, reject) => {
        lose = reject;
      }),
    );
    const { user, onOpenChange, invalidate } = await renderReceive();
    const cancel = () => screen.getByRole("button", { name: "Cancel" });
    await user.click(cancel());
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(invalidate).not.toHaveBeenCalled();

    await user.click(receive());
    await waitFor(() => {
      expect(keys()).toHaveLength(1);
    });
    await user.click(cancel());
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.module("inventory") });

    lose(new Error("timeout"));
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledTimes(2);
    });
    await user.click(cancel());
    expect(invalidate).toHaveBeenCalledTimes(3);
  });

  it("shows a refused line under its own quantity", async () => {
    orders.receivePurchaseOrder.mockRejectedValue(
      refusal("lines.0.quantity", "Only 1.00 left to receive."),
    );
    const { user } = await renderReceive();
    await user.clear(field("A4 paper"));
    await user.click(receive());

    expect(await screen.findByText("Only 1.00 left to receive.")).toBeInTheDocument();
    expect(field("Dell Latitude")).toHaveAccessibleDescription(/Only 1.00 left to receive/);
  });

  it("sends one receipt for a double submit", async () => {
    orders.receivePurchaseOrder.mockReturnValue(new Promise(() => undefined));
    await renderReceive();
    submitTwice(field("A4 paper"));

    await waitFor(() => {
      expect(orders.receivePurchaseOrder).toHaveBeenCalled();
    });
    expect(orders.receivePurchaseOrder).toHaveBeenCalledTimes(1);
  });
});
