import { ApiError } from "@schoolhub/api-client";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { PermissionKey } from "@schoolhub/types";

import {
  refusal,
  schoolToday,
  staleVersion,
} from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type PurchaseOrderRecord } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  EXPENSE_CATEGORY_ID,
  LATER_ORDER_VERSION,
  ORDER_ID,
  ORDER_VERSION,
  orderRecord,
  receiptRecord,
} from "@/services/modules/inventory/purchase-orders/__tests__/purchase-orders-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { refetchAll, renderWithClient, setUrl, stubObjectUrls } from "@/test-utils";

import { PurchaseOrderPage } from "../purchase-order-page";
import { APPROVER, ORDER_VIEWER, PURCHASER, stubOrderReads } from "./purchase-orders-support";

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

/** Every key at once; no default role holds them all. */
const EVERYTHING: PermissionKey[] = [...PURCHASER, "inventory.purchase-order.approve"];
const NUMBER = "PO-2026-00001";

function renderPage(...args: Parameters<typeof renderWithCache>) {
  return renderWithCache(...args).user;
}

function renderWithCache(
  record: PurchaseOrderRecord,
  permissions: PermissionKey[] = EVERYTHING,
  stub?: () => void,
) {
  stubOrderReads(permissions);
  orders.fetchPurchaseOrder.mockResolvedValue(record);
  stub?.();
  const { queryClient } = renderWithClient(
    <>
      <PurchaseOrderPage orderId={ORDER_ID} />
      <UserLoaded />
    </>,
  );
  return { user: userEvent.setup(), queryClient };
}

async function loaded() {
  await screen.findByRole("heading", { name: NUMBER });
  await screen.findByText(USER_LOADED);
}

const ACTIONS = [
  "Download PDF",
  "Edit",
  "Submit for approval",
  "Reject",
  "Approve",
  "Mark as ordered",
  "Receive goods",
  "Close short",
  "Cancel order",
  "Record invoice",
];
const shownActions = () =>
  ACTIONS.filter((name) => screen.queryByRole("button", { name }) !== null);

const pending = orderRecord({ status: "pending_approval", submitted_by: "user-3" });

beforeEach(() => {
  jest.clearAllMocks();
  setUrl(`/inventory/purchase-orders/${ORDER_ID}`);
});

describe("purchase order actions", () => {
  it.each<[PurchaseOrderRecord["status"], string[]]>([
    ["draft", ["Edit", "Submit for approval", "Cancel order"]],
    ["pending_approval", ["Reject", "Approve", "Cancel order"]],
    ["approved", ["Download PDF", "Mark as ordered", "Cancel order"]],
    ["ordered", ["Download PDF", "Receive goods", "Cancel order"]],
    ["partially_received", ["Download PDF", "Receive goods", "Close short", "Record invoice"]],
    ["received", ["Download PDF", "Record invoice"]],
    ["closed_short", ["Download PDF", "Record invoice"]],
    ["canceled", []],
  ])("offers what a %s order allows", async (status, expected) => {
    renderPage(orderRecord({ status }));
    await loaded();

    await waitFor(() => {
      expect(shownActions()).toEqual(expected);
    });
  });

  it.each<[PermissionKey, PurchaseOrderRecord["status"], string[]]>([
    ["inventory.purchase-order.update", "draft", ["Edit", "Submit for approval", "Cancel order"]],
    ["inventory.purchase-order.update", "pending_approval", ["Cancel order"]],
    ["inventory.purchase-order.approve", "pending_approval", ["Reject", "Approve"]],
    ["inventory.purchase-order.approve", "draft", []],
    ["inventory.purchase-order.receive", "partially_received", ["Download PDF", "Receive goods"]],
    [
      "inventory.purchase-order.update",
      "partially_received",
      ["Download PDF", "Close short", "Record invoice"],
    ],
    ["inventory.purchase-order.create", "draft", []],
  ])("%s alone on a %s order opens only its own actions", async (key, status, expected) => {
    renderPage(orderRecord({ status }), [...ORDER_VIEWER, key]);
    await loaded();

    await waitFor(() => {
      expect(shownActions()).toEqual(expected);
    });
  });

  it("approve is hidden from the creator", async () => {
    renderPage({ ...pending, created_by: "user-1" }, APPROVER);
    await loaded();
    expect(await screen.findByText(/somebody else has to decide on it/)).toBeInTheDocument();
    expect(shownActions()).toEqual([]);
    cleanup();

    renderPage({ ...pending, submitted_by: "user-1" }, APPROVER);
    await loaded();
    expect(await screen.findByText(/somebody else has to decide on it/)).toBeInTheDocument();
    expect(shownActions()).toEqual([]);
    cleanup();

    renderPage(pending, APPROVER);
    expect(await screen.findByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.queryByText(/somebody else has to decide on it/)).not.toBeInTheDocument();
  });

  it("opens the edit form on the draft", async () => {
    const user = renderPage(orderRecord());
    await user.click(await screen.findByRole("button", { name: "Edit" }));

    expect(await screen.findByRole("dialog", { name: `Edit ${NUMBER}` })).toBeInTheDocument();
  });
});

describe("the steps that need a yes", () => {
  it("submits, and shows in full that no one can approve, with a pointer", async () => {
    const issue = "Nobody else can approve this order. Have an administrator name an approver.";
    const user = renderPage(orderRecord(), [...PURCHASER, "inventory.setting.view"]);
    orders.submitPurchaseOrder.mockRejectedValueOnce(refusal("approval_tier", issue));
    await user.click(await screen.findByRole("button", { name: "Submit for approval" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Submit" }));

    expect(await dialog.findByText(issue)).toBeInTheDocument();
    expect(dialog.getByRole("link", { name: "Open approval settings" })).toHaveAttribute(
      "href",
      "/inventory/settings",
    );

    orders.submitPurchaseOrder.mockResolvedValue(pending);
    orders.fetchPurchaseOrder.mockResolvedValue(pending);
    await user.click(dialog.getByRole("button", { name: "Submit" }));
    expect(await screen.findByText("Waiting for approval")).toBeInTheDocument();
    expect(orders.submitPurchaseOrder).toHaveBeenLastCalledWith(ORDER_ID, ORDER_VERSION);
  });

  it("points without a link when the viewer cannot open the settings", async () => {
    const user = renderPage(orderRecord(), PURCHASER);
    orders.submitPurchaseOrder.mockRejectedValue(refusal("approval_tier", "Nobody can."));
    await user.click(await screen.findByRole("button", { name: "Submit for approval" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Submit" }));

    expect(await dialog.findByText(/set in the approval settings/)).toBeInTheDocument();
    expect(dialog.queryByRole("link")).not.toBeInTheDocument();
  });

  it("keeps the pointer out of any other refusal", async () => {
    const user = renderPage(orderRecord(), PURCHASER);
    orders.submitPurchaseOrder.mockRejectedValue(
      refusal("lines", "Add at least one line before submitting the order."),
    );
    await user.click(await screen.findByRole("button", { name: "Submit for approval" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Submit" }));

    expect(await dialog.findByText(/Add at least one line/)).toBeInTheDocument();
    expect(dialog.queryByText(/set in the approval settings/)).not.toBeInTheDocument();
  });

  it("says when a submitted order was approved at once", async () => {
    const approved = orderRecord({ status: "approved", auto_approved: true });
    const user = renderPage(orderRecord(), PURCHASER);
    orders.submitPurchaseOrder.mockResolvedValue(approved);
    await user.click(await screen.findByRole("button", { name: "Submit for approval" }));
    orders.fetchPurchaseOrder.mockResolvedValue(approved);
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Submit" }),
    );

    expect(await screen.findByText(/Approved automatically/)).toBeInTheDocument();
  });

  it("approves after showing the total, and shows a role the server refuses", async () => {
    const issue = "Your role may not approve an order of this total on this campus.";
    const user = renderPage(pending, APPROVER);
    orders.approvePurchaseOrder
      .mockRejectedValueOnce(refusal("approved_by", issue))
      .mockResolvedValue(orderRecord({ status: "approved" }));
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/Its total is 455,000.00/)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Approve" }));
    expect(await dialog.findByText(issue)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(orders.approvePurchaseOrder).toHaveBeenLastCalledWith(ORDER_ID, ORDER_VERSION);
  });
});

describe("marking an approved order as ordered", () => {
  async function openDialog() {
    const user = renderPage(orderRecord({ status: "approved" }));
    orders.placePurchaseOrder.mockResolvedValue(orderRecord({ status: "ordered" }));
    await user.click(await screen.findByRole("button", { name: "Mark as ordered" }));
    const dialog = within(await screen.findByRole("dialog"));
    const date = dialog.getByLabelText("Order date");
    await waitFor(() => {
      expect(date).toHaveValue(schoolToday());
    });
    const submit = () => user.click(dialog.getByRole("button", { name: "Mark as ordered" }));
    return { dialog, date, submit };
  }

  it("dates it today unless told otherwise", async () => {
    const { submit } = await openDialog();
    await submit();

    await waitFor(() => {
      expect(orders.placePurchaseOrder).toHaveBeenCalledWith(ORDER_ID, {
        order_date: schoolToday(),
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("takes an earlier day, and refuses a later one before sending it", async () => {
    const { dialog, date, submit } = await openDialog();
    fireEvent.change(date, { target: { value: "2099-01-01" } });
    await submit();
    expect(await dialog.findByText("This date is in the future.")).toBeInTheDocument();
    expect(orders.placePurchaseOrder).not.toHaveBeenCalled();

    fireEvent.change(date, { target: { value: "2026-01-10" } });
    await submit();
    await waitFor(() => {
      expect(orders.placePurchaseOrder).toHaveBeenCalledWith(ORDER_ID, {
        order_date: "2026-01-10",
      });
    });
  });

  it("shows the server's refusals: the date's under it, any other above the form", async () => {
    const { dialog, date, submit } = await openDialog();
    orders.placePurchaseOrder
      .mockRejectedValueOnce(refusal("order_date", "Not on this day."))
      .mockRejectedValueOnce(refusal("status", "Only an approved order can be placed."));
    await submit();
    expect(await dialog.findByText("Not on this day.")).toBeInTheDocument();
    expect(date).toBeInvalid();

    await submit();
    expect(await dialog.findByText("Only an approved order can be placed.")).toBeInTheDocument();
  });
});

describe("a step the server refused for the order's status", () => {
  it.each([
    ["Submit for approval", "Submit", orders.submitPurchaseOrder],
    ["Cancel order", "Cancel order", orders.cancelPurchaseOrder],
  ] as const)("%s shows the status the order has now", async (action, confirm, call) => {
    const user = renderPage(orderRecord());
    call.mockRejectedValue(refusal("status", "This order is pending approval."));
    await user.click(await screen.findByRole("button", { name: action }));
    orders.fetchPurchaseOrder.mockResolvedValue(pending);
    const role = action === "Cancel order" ? "dialog" : "alertdialog";
    const dialog = within(await screen.findByRole(role));
    const reason = dialog.queryByRole("textbox");
    if (reason) await user.type(reason, "Too dear");
    await user.click(dialog.getByRole("button", { name: confirm }));

    expect(await dialog.findByText("This order is pending approval.")).toBeInTheDocument();
    expect(await screen.findByText("Waiting for approval")).toBeInTheDocument();
  });
});

it("holds the reject dialog open until the server answers", async () => {
  let answer: () => void = () => undefined;
  orders.rejectPurchaseOrder.mockReturnValue(
    new Promise((resolve) => {
      answer = () => {
        resolve(orderRecord());
      };
    }),
  );
  const user = renderPage(pending);
  await user.click(await screen.findByRole("button", { name: "Reject" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByRole("textbox", { name: "Note" }), "Too many");
  await user.click(dialog.getByRole("button", { name: "Reject" }));
  await waitFor(() => {
    expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });
  await user.keyboard("{Escape}");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(toast.success).not.toHaveBeenCalled();

  orders.fetchPurchaseOrder.mockResolvedValue(orderRecord());
  answer();
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  expect(toast.success).toHaveBeenCalled();
  expect(await screen.findByText("Draft")).toBeInTheDocument();
});

describe("an order that changed after the dialog opened", () => {
  /** The same order, raised by another user since. */
  const raised = (record: PurchaseOrderRecord) => ({
    ...record,
    total_amount: "900000.00",
    updated_at: LATER_ORDER_VERSION,
  });

  it.each([
    ["Submit for approval", "Submit", orderRecord(), orders.submitPurchaseOrder],
    ["Approve", "Approve", pending, orders.approvePurchaseOrder],
  ] as const)("%s shows the new total and waits for another yes", async (...args) => {
    const [action, confirm, record, call] = args;
    const { user, queryClient } = renderWithCache(record);
    call.mockRejectedValueOnce(staleVersion()).mockResolvedValue(record);
    await user.click(await screen.findByRole("button", { name: action }));
    const dialog = within(await screen.findByRole("alertdialog"));
    orders.fetchPurchaseOrder.mockResolvedValue(raised(record));
    // A read behind the dialog changes neither the total it shows nor the version it sends.
    await refetchAll(queryClient);
    expect(dialog.getByText(/Its total is 455,000.00/)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: confirm }));

    expect(await dialog.findByText(/^This record changed since you opened it/)).toBeInTheDocument();
    expect(await dialog.findByText(/read again and its total is 900,000.00/)).toBeInTheDocument();
    expect(call.mock.calls).toEqual([[ORDER_ID, ORDER_VERSION]]);

    await user.click(dialog.getByRole("button", { name: confirm }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(call.mock.calls).toEqual([
      [ORDER_ID, ORDER_VERSION],
      [ORDER_ID, LATER_ORDER_VERSION],
    ]);
  });

  it("cannot be approved until it could be read again", async () => {
    const user = renderPage(pending);
    orders.approvePurchaseOrder.mockRejectedValue(staleVersion());
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    orders.fetchPurchaseOrder.mockRejectedValue(new Error("offline"));
    await user.click(dialog.getByRole("button", { name: "Approve" }));

    expect(await dialog.findByText(/^The latest version could not be read/)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Approve" })).toBeDisabled();
    orders.fetchPurchaseOrder.mockResolvedValue(raised(pending));
    await user.click(dialog.getByRole("button", { name: "Try again" }));
    expect(await dialog.findByText(/its total is 900,000.00/)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("cannot be approved any more once somebody else decided on it", async () => {
    const user = renderPage(pending);
    orders.approvePurchaseOrder.mockRejectedValue(staleVersion());
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    orders.fetchPurchaseOrder.mockResolvedValue({ ...raised(pending), status: "approved" });
    await user.click(dialog.getByRole("button", { name: "Approve" }));

    expect(await dialog.findByText(/^The order is at another step now/)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Approve" })).toBeDisabled();
  });

  it("keeps the note of a rejection, and sends it for the new version", async () => {
    const user = renderPage(pending);
    orders.rejectPurchaseOrder
      .mockRejectedValueOnce(staleVersion())
      .mockResolvedValue(orderRecord());
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Note" }), "Too many");
    orders.fetchPurchaseOrder.mockResolvedValue(raised(pending));
    await user.click(dialog.getByRole("button", { name: "Reject" }));

    expect(await dialog.findByText(/^This record changed since you opened it/)).toBeInTheDocument();
    expect(await dialog.findByText(/^The order was read again/)).toBeInTheDocument();
    expect(dialog.getByRole("textbox", { name: "Note" })).toHaveValue("Too many");
    expect(orders.rejectPurchaseOrder).toHaveBeenCalledTimes(1);

    await user.click(dialog.getByRole("button", { name: "Reject" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(orders.rejectPurchaseOrder.mock.calls).toEqual([
      [ORDER_ID, "Too many", ORDER_VERSION],
      [ORDER_ID, "Too many", LATER_ORDER_VERSION],
    ]);
  });
});

describe("the steps that ask why", () => {
  it.each([
    ["Reject", "Note", pending, orders.rejectPurchaseOrder],
    ["Cancel order", "Reason", pending, orders.cancelPurchaseOrder],
    [
      "Close short",
      "Reason",
      orderRecord({ status: "partially_received" }),
      orders.closePurchaseOrder,
    ],
  ] as const)("%s sends what was written, and keeps it when refused", async (...args) => {
    const [action, label, record, call] = args;
    const user = renderPage(record);
    call.mockRejectedValueOnce(refusal("status", "Not from here.")).mockResolvedValue(record);
    await user.click(await screen.findByRole("button", { name: action }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: action }));
    expect(call).not.toHaveBeenCalled();

    await user.type(dialog.getByRole("textbox", { name: label }), "Too dear");
    await user.click(dialog.getByRole("button", { name: action }));
    expect(await dialog.findByText("Not from here.")).toBeInTheDocument();
    expect(dialog.getByRole("textbox", { name: label })).toHaveValue("Too dear");
    await user.click(dialog.getByRole("button", { name: action }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    const version = action === "Reject" ? [ORDER_VERSION] : [];
    expect(call).toHaveBeenLastCalledWith(ORDER_ID, "Too dear", ...version);
  });
});

describe("what the page says", () => {
  it.each<[string, Partial<PurchaseOrderRecord>, string[]]>([
    [
      "a rejection on the draft",
      { decision_note: "Ask for three quotes" },
      ["This order was rejected.", "Note: Ask for three quotes"],
    ],
    [
      "why it was canceled",
      { status: "canceled", cancel_reason: "Not needed" },
      ["This order was canceled.", "Reason: Not needed"],
    ],
    [
      "why it was closed short",
      { status: "closed_short", closed_short_reason: "Out of stock" },
      ["closed before everything arrived", "Reason: Out of stock"],
    ],
  ])("shows %s", async (_what, overrides, texts) => {
    renderPage(orderRecord(overrides));
    await loaded();

    for (const text of texts) {
      expect(screen.getByText(text, { exact: false })).toBeInTheDocument();
    }
  });

  it("shows the lines, the server's totals and the category", async () => {
    renderPage(
      orderRecord({ expense_category_id: EXPENSE_CATEGORY_ID, notes: "Leave at the gate" }),
      [...ORDER_VIEWER, "fees.expense.view"],
    );
    await loaded();

    const lines = within(screen.getByRole("table", { name: "Order lines" }));
    expect(lines.getByText("10 ream")).toBeInTheDocument();
    expect(lines.getByText("Computers")).toBeInTheDocument();
    expect(lines.getByText("4,505.00")).toBeInTheDocument();
    const totals = within(screen.getByRole("group", { name: "Totals" }));
    expect(totals.getByText("454,505.00")).toBeInTheDocument();
    expect(totals.getByText("455,000.00")).toBeInTheDocument();
    expect(screen.getByText("Leave at the gate")).toBeInTheDocument();
    expect(await screen.findByText("5100 Supplies")).toBeInTheDocument();
  });

  it("says a draft without lines cannot be submitted yet", async () => {
    renderPage(orderRecord({ lines: [] }));

    expect(await screen.findByText(/An order needs at least one/)).toBeInTheDocument();
  });

  it("shows what was ordered, received, billed and not billed, and each delivery", async () => {
    renderPage(orderRecord({ status: "partially_received" }), ORDER_VIEWER, () => {
      orders.fetchReceiptPage.mockResolvedValue(
        onePage([
          receiptRecord(),
          receiptRecord({
            id: "r-2",
            delivery_note_no: "",
            lines: receiptRecord().lines.map((line) => ({
              ...line,
              item_type: "asset",
              stock_item_name: null,
              unit: null,
              description: "Dell Latitude",
              quantity: "2.00",
            })),
          }),
        ]),
      );
    });

    const match = within(
      await screen.findByRole("table", { name: "Ordered, received and billed" }),
    );
    expect(match.getByRole("row", { name: /A4 paper 10 8 2 3,604.00/ })).toBeInTheDocument();
    expect(screen.getByText("Received, not billed").nextSibling).toHaveTextContent("3,604.00");
    const deliveries = within(await screen.findByRole("table", { name: "Deliveries" }));
    expect(deliveries.getByText("DN-77")).toBeInTheDocument();
    expect(deliveries.getByText("A4 paper: 8 ream")).toBeInTheDocument();
    expect(deliveries.getByText("Dell Latitude: 2")).toBeInTheDocument();
  });

  it("retries the comparison alone when it fails", async () => {
    const user = renderPage(orderRecord({ status: "ordered" }), ORDER_VIEWER, () => {
      orders.fetchPurchaseOrderMatch.mockRejectedValueOnce(new Error("offline"));
    });
    expect(await screen.findByText("The comparison could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByRole("table", { name: "Ordered, received and billed" }),
    ).toBeInTheDocument();
  });

  it("asks for no delivery, comparison or bill before the order is placed", async () => {
    renderPage(orderRecord({ status: "approved" }));
    await loaded();

    expect(orders.fetchReceiptPage).not.toHaveBeenCalled();
    expect(orders.fetchPurchaseOrderMatch).not.toHaveBeenCalled();
    expect(Services.purchaseInvoices.fetchInvoicePage).not.toHaveBeenCalled();
  });
});

describe("the PDF", () => {
  it("is saved under the order's number, and says when it fails", async () => {
    const restore = stubObjectUrls("blob:order");
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
      // jsdom does not navigate on click.
    });
    const user = renderPage(orderRecord({ status: "approved" }), ORDER_VIEWER);
    orders.downloadPurchaseOrder
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(new Blob(["%PDF"]));
    await user.click(await screen.findByRole("button", { name: "Download PDF" }));
    expect(await screen.findByText("The PDF could not be downloaded.")).toBeInTheDocument();
    expect(click).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Download PDF" }));
    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1);
    });
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe(`${NUMBER}.pdf`);
    // `saveBlob` lets go of the blob a tick later, before the stubs go.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    click.mockRestore();
    restore();
  });
});

describe("an order that does not load", () => {
  it("says it was not found, with a way back", async () => {
    renderPage(orderRecord(), PURCHASER, () => {
      orders.fetchPurchaseOrder.mockRejectedValue(
        new ApiError({
          code: "not_found",
          message: "Not found.",
          status: 404,
          url: "/purchase-orders/x",
          details: [],
        }),
      );
    });

    expect(await screen.findByText("Purchase order not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to purchase orders" })).toHaveAttribute(
      "href",
      "/inventory/purchase-orders",
    );
  });

  it("offers a retry on any other failure", async () => {
    const user = renderPage(orderRecord(), PURCHASER, () => {
      orders.fetchPurchaseOrder
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(orderRecord());
    });
    expect(await screen.findByText("The purchase order could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: NUMBER })).toBeInTheDocument();
  });
});
