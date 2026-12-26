import { onlineManager, type QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  refusal,
  schoolToday,
  staleVersion,
} from "@/features/inventory/assets/__tests__/assets-support";
import { Services } from "@/services";
import {
  LATER_ORDER_VERSION,
  ORDER_ID,
  ORDER_VERSION,
  orderRecord,
  receiptRecord,
  stockLine,
} from "@/services/modules/inventory/purchase-orders/__tests__/purchase-orders-fixtures";
import { refetchAll, renderWithClient, setUrl } from "@/test-utils";

import { PurchaseOrderPage } from "../purchase-order-page";
import { lostAnswer, PURCHASER, stubOrderReads } from "./purchase-orders-support";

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

/** Ten reams ordered, with `received` of them in. */
const withReceived = (received: string) =>
  orderRecord({
    status: received === "0.00" ? "ordered" : "partially_received",
    order_date: "2026-01-10",
    lines: [stockLine({ received_quantity: received })],
    updated_at: received === "0.00" ? ORDER_VERSION : LATER_ORDER_VERSION,
  });

const dialog = () => within(screen.getByRole("dialog"));
const field = (name: string) => dialog().getByRole("textbox", { name });
const button = (name: string) => dialog().getByRole("button", { name });
const keys = () => orders.receivePurchaseOrder.mock.calls.map((call) => call[2]);
const bodies = () => orders.receivePurchaseOrder.mock.calls.map((call) => call[1]);

/** The client of the last render. */
let queryClient: QueryClient;

type User = ReturnType<typeof userEvent.setup>;

async function openForm(user: User) {
  await user.click(await screen.findByRole("button", { name: "Receive goods" }));
  await screen.findByRole("dialog");
  await waitFor(() => {
    expect(screen.getByLabelText("Received on")).toHaveValue(schoolToday());
  });
}

/** Opens the page and sends a delivery of four of the ten reams. */
async function sendFour() {
  stubOrderReads(PURCHASER);
  orders.fetchPurchaseOrder.mockResolvedValue(withReceived("0.00"));
  ({ queryClient } = renderWithClient(<PurchaseOrderPage orderId={ORDER_ID} />));
  const user = userEvent.setup();
  await openForm(user);
  await user.clear(field("A4 paper"));
  await user.type(field("A4 paper"), "4");
  await user.click(button("Receive"));
  await waitFor(() => {
    expect(keys()).toHaveLength(1);
  });
  return user;
}

/** From now on the server says that `received` reams are in. */
const nowReceived = (received: string) => {
  orders.fetchPurchaseOrder.mockResolvedValue(withReceived(received));
};

beforeEach(() => {
  jest.clearAllMocks();
  orders.receivePurchaseOrder.mockReset();
  setUrl(`/inventory/purchase-orders/${ORDER_ID}`);
});

afterEach(() => {
  onlineManager.setOnline(true);
});

describe("a delivery whose answer was lost", () => {
  it("is not sent again once edited, when the order shows it was recorded", async () => {
    orders.receivePurchaseOrder.mockImplementation(() => {
      nowReceived("4.00");
      return Promise.reject(lostAnswer());
    });
    const user = await sendFour();
    expect(await screen.findByText(/this delivery may already be recorded/)).toBeInTheDocument();

    await user.type(field("Delivery note number"), "DN-78");
    expect(await screen.findByText(/it was probably recorded/)).toBeInTheDocument();
    expect(button("Receive")).toBeDisabled();

    await user.click(button("Cancel"));
    await openForm(user);
    expect(await screen.findByText(/its answer did not arrive/)).toBeInTheDocument();
    expect(field("A4 paper")).toHaveValue("6.00");
    expect(keys()).toHaveLength(1);
  });

  it("may be sent edited, under a new key, once the order shows it was not recorded", async () => {
    orders.receivePurchaseOrder
      .mockRejectedValueOnce(lostAnswer())
      .mockResolvedValue(receiptRecord());
    const user = await sendFour();
    await screen.findByText(/this delivery may already be recorded/);
    await user.type(field("Delivery note number"), "DN-78");
    expect(await screen.findByText(/Check Deliveries before you send/)).toBeInTheDocument();
    await user.click(button("Receive"));

    await waitFor(() => {
      expect(keys()).toHaveLength(2);
    });
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it("holds a reopened form until the answer is known and the order was read", async () => {
    let lose: (error: Error) => void = () => undefined;
    orders.receivePurchaseOrder.mockReturnValue(
      new Promise((_resolve, reject) => {
        lose = reject;
      }),
    );
    const user = await sendFour();
    await user.click(button("Cancel"));
    await openForm(user);
    expect(screen.getByText(/has not been answered yet/)).toBeInTheDocument();
    expect(button("Receive")).toBeDisabled();

    orders.fetchPurchaseOrder.mockRejectedValue(new Error("offline"));
    lose(lostAnswer());
    expect(await screen.findByText(/No delivery can be sent until it is read/)).toBeInTheDocument();
    expect(button("Receive")).toBeDisabled();

    nowReceived("4.00");
    await user.click(button("Check again"));
    expect(await screen.findByText(/Check Deliveries before you send/)).toBeInTheDocument();
    await waitFor(() => {
      expect(field("A4 paper")).toHaveValue("6.00");
    });
    expect(button("Receive")).toBeEnabled();
    expect(keys()).toHaveLength(1);
  });

  it("ends unanswered again when it is retried while offline, and can be closed", async () => {
    orders.receivePurchaseOrder.mockRejectedValue(lostAnswer());
    const user = await sendFour();
    await screen.findByText(/this delivery may already be recorded/);
    onlineManager.setOnline(false);
    await user.click(button("Receive"));

    await waitFor(() => {
      expect(keys()).toHaveLength(2);
    });
    expect(keys()[1]).toBe(keys()[0]);
    expect(await screen.findByText(/this delivery may already be recorded/)).toBeInTheDocument();
    await waitFor(() => {
      expect(button("Receive")).toBeEnabled();
    });
    await user.click(button("Cancel"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("is settled by a refusal of the same delivery", async () => {
    orders.receivePurchaseOrder
      .mockRejectedValueOnce(lostAnswer())
      .mockRejectedValue(refusal("lines.0.quantity", "Only 3.00 left to receive."));
    const user = await sendFour();
    await screen.findByText(/this delivery may already be recorded/);
    await user.click(button("Receive"));

    expect(await screen.findByText("Only 3.00 left to receive.")).toBeInTheDocument();
    await waitFor(() => {
      expect(button("Receive")).toBeEnabled();
    });
    expect(screen.queryByText(/may already be recorded/)).not.toBeInTheDocument();
    expect(keys()[1]).toBe(keys()[0]);
  });

  it("is sent again just as it was, although the order was read since", async () => {
    orders.receivePurchaseOrder
      .mockImplementationOnce(() => {
        nowReceived("4.00");
        return Promise.reject(lostAnswer());
      })
      .mockResolvedValue(receiptRecord());
    const user = await sendFour();
    await screen.findByText(/this delivery may already be recorded/);
    await waitFor(() => {
      expect(field("A4 paper")).toHaveAccessibleDescription(/6 ream still to come/);
    });
    await user.click(button("Receive"));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(bodies()[0]).toMatchObject({ updated_at: ORDER_VERSION });
    expect(bodies()[1]).toEqual(bodies()[0]);
    expect(keys()[1]).toBe(keys()[0]);
  });

  it("is settled when the order has changed by the time it is sent again", async () => {
    orders.receivePurchaseOrder
      .mockRejectedValueOnce(lostAnswer())
      .mockRejectedValueOnce(staleVersion())
      .mockResolvedValue(receiptRecord());
    const user = await sendFour();
    await screen.findByText(/this delivery may already be recorded/);
    nowReceived("2.00");
    await user.click(button("Receive"));

    expect(await screen.findByText(/^The order changed since you opened/)).toBeInTheDocument();
    await waitFor(() => {
      expect(button("Receive")).toBeEnabled();
    });
    await user.click(button("Receive"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(keys()[1]).toBe(keys()[0]);
    expect(keys()[2]).not.toBe(keys()[0]);
    expect(bodies()[2]).toMatchObject({ updated_at: LATER_ORDER_VERSION });
  });

  it("is settled with every other unanswered one once the order has changed", async () => {
    orders.receivePurchaseOrder
      .mockRejectedValueOnce(lostAnswer())
      .mockRejectedValueOnce(lostAnswer())
      .mockRejectedValueOnce(staleVersion())
      .mockRejectedValue(refusal("received_on", "The school was closed."));
    const user = await sendFour();
    await screen.findByText(/this delivery may already be recorded/);
    await user.type(field("Delivery note number"), "DN-78");
    await screen.findByText(/its answer did not arrive/);
    await user.click(button("Receive"));
    await screen.findByText(/this delivery may already be recorded/);
    nowReceived("2.00");
    await user.click(button("Receive"));
    await screen.findByText(/^The order changed since you opened/);
    await waitFor(() => {
      expect(button("Receive")).toBeEnabled();
    });
    await user.click(button("Receive"));

    expect(await screen.findByText("The school was closed.")).toBeInTheDocument();
    await waitFor(() => {
      expect(button("Receive")).toBeEnabled();
    });
    expect(new Set(keys()).size).toBe(3);
    // Neither lost delivery is spoken of any more.
    expect(screen.queryByText(/its answer did not arrive/)).not.toBeInTheDocument();
  });
});

it("leaves a form opened since on screen when the earlier delivery is recorded late", async () => {
  let record: () => void = () => undefined;
  orders.receivePurchaseOrder.mockReturnValue(
    new Promise((resolve) => {
      record = () => {
        resolve(receiptRecord());
      };
    }),
  );
  const user = await sendFour();
  await user.click(button("Cancel"));
  await openForm(user);
  await user.type(field("Delivery note number"), "DN-79");

  nowReceived("4.00");
  record();
  expect(await screen.findByText(/The delivery sent before is now recorded/)).toBeInTheDocument();
  expect(field("Delivery note number")).toHaveValue("DN-79");
  // The form still holds all ten, which is too much by now, and the error says what is left.
  await waitFor(() => {
    expect(field("A4 paper")).toHaveAccessibleDescription("Only 6 ream still to come.");
  });
  expect(button("Receive")).toBeEnabled();

  // The form told the user what changed, so it now stands on the order as read since.
  orders.receivePurchaseOrder.mockResolvedValue(receiptRecord());
  await user.clear(field("A4 paper"));
  await user.type(field("A4 paper"), "6");
  await user.click(button("Receive"));
  await waitFor(() => {
    expect(bodies()).toHaveLength(2);
  });
  expect(bodies()[1]).toMatchObject({ updated_at: LATER_ORDER_VERSION });
});

it("keeps the version the user was told of when others receive on the order after that", async () => {
  let record: () => void = () => undefined;
  orders.receivePurchaseOrder.mockReturnValue(
    new Promise((resolve) => {
      record = () => {
        resolve(receiptRecord());
      };
    }),
  );
  const user = await sendFour();
  await user.click(button("Cancel"));
  await openForm(user);
  await user.clear(field("A4 paper"));
  await user.type(field("A4 paper"), "3");
  nowReceived("4.00");
  record();
  await screen.findByText(/The delivery sent before is now recorded/);
  await waitFor(() => {
    expect(field("A4 paper")).toHaveAccessibleDescription(/6 ream still to come/);
  });

  // Another keeper records the same 3, and a reconnect reads the order again.
  orders.fetchPurchaseOrder.mockResolvedValue({
    ...withReceived("7.00"),
    updated_at: "2026-12-03T09:00:00.000001Z",
  });
  await refetchAll(queryClient);
  expect(field("A4 paper")).toHaveAccessibleDescription(/3 ream still to come/);
  orders.receivePurchaseOrder.mockRejectedValue(staleVersion());
  await user.click(button("Receive"));

  expect(await screen.findByText(/^The order changed since you opened/)).toBeInTheDocument();
  expect(bodies()[1]).toMatchObject({ updated_at: LATER_ORDER_VERSION });
});

it("keeps the quantities typed over an order that somebody else received on since", async () => {
  orders.receivePurchaseOrder
    .mockImplementationOnce(() => {
      nowReceived("8.00");
      return Promise.reject(staleVersion());
    })
    .mockResolvedValue(receiptRecord());
  const user = await sendFour();

  expect(await screen.findByText(/^This record changed since you opened it/)).toBeInTheDocument();
  expect(await screen.findByText(/^The order changed since you opened/)).toBeInTheDocument();
  expect(field("A4 paper")).toHaveValue("4");
  await waitFor(() => {
    expect(field("A4 paper")).toHaveAccessibleDescription("Only 2 ream still to come.");
  });
  expect(keys()).toHaveLength(1);

  await user.clear(field("A4 paper"));
  await user.type(field("A4 paper"), "2");
  await user.click(button("Receive"));
  await waitFor(() => {
    expect(keys()).toHaveLength(2);
  });
  expect(bodies()[0]).toMatchObject({ updated_at: ORDER_VERSION });
  expect(bodies()[1]).toMatchObject({ updated_at: LATER_ORDER_VERSION });
  expect(keys()[1]).not.toBe(keys()[0]);
});

it.each(["closed_short", "canceled"] as const)(
  "cannot be sent any more once the order is %s",
  async (status) => {
    orders.receivePurchaseOrder.mockImplementation(() => {
      orders.fetchPurchaseOrder.mockResolvedValue({ ...withReceived("2.00"), status });
      return Promise.reject(staleVersion());
    });
    await sendFour();

    expect(await screen.findByText(/^The order is at another step now/)).toBeInTheDocument();
    expect(screen.queryByText(/^The order changed since you opened/)).not.toBeInTheDocument();
    expect(field("A4 paper")).toHaveValue("4");
    expect(button("Receive")).toBeDisabled();
    expect(button("Cancel")).toBeEnabled();
  },
);

it("says when the order could not be read again", async () => {
  orders.receivePurchaseOrder.mockImplementation(() => {
    orders.fetchPurchaseOrder.mockRejectedValue(new Error("offline"));
    return Promise.resolve(receiptRecord());
  });
  const user = await sendFour();
  expect(await screen.findByText(/this page may be out of date/)).toBeInTheDocument();

  nowReceived("4.00");
  await user.click(await screen.findByRole("button", { name: "Try again" }));
  await waitFor(() => {
    expect(screen.queryByText(/this page may be out of date/)).not.toBeInTheDocument();
  });
});
