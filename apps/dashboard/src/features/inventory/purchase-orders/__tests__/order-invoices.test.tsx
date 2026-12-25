import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PermissionKey } from "@schoolhub/types";
import { toast } from "sonner";

import { refusal, submitTwice } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type PurchaseInvoiceRecord, type PurchaseOrderRecord } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { inventorySettings } from "@/services/modules/inventory/inventory-settings/__tests__/inventory-settings-fixtures";
import {
  BILL_FILE_ID,
  INVOICE_ID,
  invoiceRecord,
} from "@/services/modules/inventory/purchase-invoices/__tests__/purchase-invoices-fixtures";
import {
  EXPENSE_CATEGORY_ID,
  matchRecord,
  ORDER_ID,
  orderRecord,
} from "@/services/modules/inventory/purchase-orders/__tests__/purchase-orders-fixtures";
import { pick } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { OrderInvoicesCard } from "../order-invoices-card";
import {
  financeOff,
  lostAnswer,
  ORDER_VIEWER,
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

const invoices = jest.mocked(Services.purchaseInvoices);

const BILLABLE = orderRecord({ status: "partially_received", order_date: "2026-01-10" });
const WITH_FINANCE: PermissionKey[] = [...PURCHASER, "fees.expense.view", "inventory.setting.view"];

interface RenderOptions {
  saved?: PurchaseInvoiceRecord[];
  permissions?: PermissionKey[];
  order?: PurchaseOrderRecord;
  stub?: () => void;
}

function renderCard({ saved = [], permissions = PURCHASER, order, stub }: RenderOptions = {}) {
  stubOrderReads(permissions);
  invoices.fetchInvoicePage.mockResolvedValue(onePage(saved));
  stub?.();
  renderWithProviders(
    <>
      <OrderInvoicesCard order={order ?? BILLABLE} />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

type User = ReturnType<typeof userEvent.setup>;

const box = (name: string) => screen.getByRole("textbox", { name });
const save = () => screen.getByRole("button", { name: "Save" });
const NOTE = "Why the bills exceed what was received";

/** Opens "Record invoice" and fills what every bill needs. */
async function fillInvoice(user: User, amount = "2000") {
  await user.click(await screen.findByRole("button", { name: "Record invoice" }));
  await screen.findByRole("dialog");
  await user.type(box("Invoice number"), "INV-9");
  await user.type(screen.getByLabelText("Invoice date"), "2026-01-21");
  await user.type(box("Net amount"), amount);
}

async function openEdit(user: User) {
  await user.click(await screen.findByRole("button", { name: "Edit INV-9" }));
  await screen.findByRole("dialog", { name: "Edit invoice INV-9" });
}

beforeEach(() => {
  jest.clearAllMocks();
  setUrl(`/inventory/purchase-orders/${ORDER_ID}`);
});

describe("recording an invoice", () => {
  it("sends the bill against the order, and says it went to finance", async () => {
    invoices.createInvoice.mockResolvedValue(invoiceRecord());
    const user = renderCard();
    await fillInvoice(user);
    await user.type(box("Tax"), "340");
    await pick(user, "Payment method", "Cheque");
    await user.click(save());

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(invoices.createInvoice.mock.calls).toEqual([
      [
        {
          purchase_order_id: ORDER_ID,
          invoice_no: "INV-9",
          invoice_date: "2026-01-21",
          amount: "2000.00",
          tax_amount: "340.00",
          payment_method: "cheque",
          expense_category_id: null,
          file_id: null,
          variance_note: "",
        },
      ],
    ]);
    await waitFor(() => {
      expect(invoices.fetchInvoicePage).toHaveBeenCalledTimes(2);
    });
  });

  it("asks why once the bills pass what was received", async () => {
    invoices.createInvoice.mockResolvedValue(invoiceRecord({ expense_status: null }));
    const user = renderCard();
    await fillInvoice(user, "3604");
    expect(screen.queryByRole("textbox", { name: NOTE })).not.toBeInTheDocument();
    await user.type(box("Net amount"), ".01");
    expect(await screen.findByRole("textbox", { name: NOTE })).toBeInTheDocument();
    expect(screen.getByText(/the bills pass the 3,604.00 received so far/)).toBeInTheDocument();
    await user.click(save());

    expect(
      await screen.findByText("Say why the bills exceed the value of the received goods."),
    ).toBeInTheDocument();
    expect(invoices.createInvoice).not.toHaveBeenCalled();

    await user.type(box(NOTE), "Freight");
    await user.click(save());
    await waitFor(() => {
      expect(invoices.createInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ amount: "3604.01", variance_note: "Freight" }),
      );
    });
  });

  it("shows the note, and the server's reason, when only the server asks for it", async () => {
    const issue = "The order's invoices exceed the value of the received goods. Say why.";
    invoices.createInvoice.mockRejectedValue(refusal("variance_note", issue));
    const user = renderCard();
    await fillInvoice(user);
    await user.click(save());

    expect(await screen.findByText(issue)).toBeInTheDocument();
    expect(box(NOTE)).toHaveAccessibleDescription(issue);
    expect(box("Invoice number")).toHaveValue("INV-9");
  });

  it("holds Save while the bill uploads, then sends its file", async () => {
    let finish: (fileId: string) => void = () => undefined;
    jest.mocked(Services.files.uploadFile).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    invoices.createInvoice.mockResolvedValue(invoiceRecord());
    const user = renderCard();
    await fillInvoice(user);
    const bill = new File(["x"], "bill.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText("Supplier's bill (PDF or image)"), bill);
    expect(Services.files.uploadFile).toHaveBeenCalledWith(bill, "inventory.invoice");
    expect(save()).toBeDisabled();
    finish(BILL_FILE_ID);

    expect(await screen.findByText("bill.pdf")).toBeInTheDocument();
    await user.click(save());
    await waitFor(() => {
      expect(invoices.createInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ file_id: BILL_FILE_ID }),
      );
    });
  });

  it("shows a number already used under the number, and keeps the form", async () => {
    const issue = "An invoice with this number is already recorded for this supplier.";
    invoices.createInvoice.mockRejectedValue(refusal("invoice_no", issue));
    const user = renderCard();
    await fillInvoice(user);
    await user.click(save());

    expect(await screen.findByText(issue)).toBeInTheDocument();
    expect(box("Invoice number")).toHaveAccessibleDescription(issue);
    expect(box("Net amount")).toHaveValue("2000");
  });

  it("records one invoice for a double submit", async () => {
    invoices.createInvoice.mockReturnValue(new Promise(() => undefined));
    const user = renderCard();
    await fillInvoice(user);
    submitTwice(box("Net amount"));

    await waitFor(() => {
      expect(invoices.createInvoice).toHaveBeenCalled();
    });
    expect(invoices.createInvoice).toHaveBeenCalledTimes(1);
  });
});

describe("an invoice whose answer was lost", () => {
  const found = "Invoice INV-9 was already recorded. Check its details in the list.";
  const unknown = /Saving again looks for it first/;
  const warning = jest.mocked(toast.warning);

  it("is said to be recorded when the order's invoices hold it", async () => {
    invoices.createInvoice.mockRejectedValue(lostAnswer());
    const user = renderCard();
    await fillInvoice(user);
    invoices.findRecordedInvoice.mockResolvedValueOnce(invoiceRecord());
    invoices.fetchInvoicePage.mockResolvedValue(onePage([invoiceRecord()]));
    await user.click(save());

    await waitFor(() => {
      expect(warning).toHaveBeenCalledWith(found);
    });
    expect(invoices.findRecordedInvoice).toHaveBeenCalledWith(ORDER_ID, "INV-9");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByText("INV-9")).toBeInTheDocument();
  });

  it("is looked for before a retry, which asks for no note and sends nothing", async () => {
    invoices.createInvoice.mockRejectedValue(lostAnswer());
    invoices.findRecordedInvoice
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(invoiceRecord());
    const user = renderCard();
    await fillInvoice(user, "3604");
    // The match counts the first copy from now on.
    jest
      .mocked(Services.purchaseOrders.fetchPurchaseOrderMatch)
      .mockResolvedValue(matchRecord({ billed: "3604.00", received_not_billed: "0.00" }));
    await user.click(save());
    expect(await screen.findByText(unknown)).toBeInTheDocument();
    await waitFor(() => {
      expect(Services.purchaseOrders.fetchPurchaseOrderMatch).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByRole("textbox", { name: NOTE })).not.toBeInTheDocument();

    await user.click(save());
    await waitFor(() => {
      expect(warning).toHaveBeenCalledWith(found);
    });
    expect(invoices.createInvoice).toHaveBeenCalledTimes(1);
  });

  it("is looked for under its first number after the number was changed", async () => {
    invoices.createInvoice.mockRejectedValue(lostAnswer());
    invoices.findRecordedInvoice
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(invoiceRecord());
    const user = renderCard();
    await fillInvoice(user);
    await user.click(save());
    await screen.findByText(unknown);
    await user.type(box("Invoice number"), "-B");
    await user.click(save());

    await waitFor(() => {
      expect(warning).toHaveBeenCalledWith(found);
    });
    expect(invoices.findRecordedInvoice).toHaveBeenLastCalledWith(ORDER_ID, "INV-9");
    expect(invoices.createInvoice).toHaveBeenCalledTimes(1);
  });

  it("is sent again when it was not recorded", async () => {
    invoices.createInvoice.mockRejectedValueOnce(lostAnswer()).mockResolvedValue(invoiceRecord());
    const user = renderCard();
    await fillInvoice(user);
    await user.click(save());
    await screen.findByText(unknown);
    await user.click(save());

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(invoices.createInvoice).toHaveBeenCalledTimes(2);
    expect(warning).not.toHaveBeenCalled();
  });

  it("shows in the list once the form is closed on a save still out", async () => {
    invoices.createInvoice.mockReturnValue(new Promise(() => undefined));
    const user = renderCard();
    await fillInvoice(user);
    await user.click(save());
    await waitFor(() => {
      expect(invoices.createInvoice).toHaveBeenCalled();
    });
    invoices.fetchInvoicePage.mockResolvedValue(onePage([invoiceRecord()]));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByText("INV-9")).toBeInTheDocument();
  });
});

it("leaves a form opened since on screen when an earlier invoice is recorded late", async () => {
  let record: () => void = () => undefined;
  invoices.createInvoice.mockReturnValue(
    new Promise((resolve) => {
      record = () => {
        resolve(invoiceRecord());
      };
    }),
  );
  const user = renderCard();
  await fillInvoice(user);
  await user.click(save());
  await waitFor(() => {
    expect(invoices.createInvoice).toHaveBeenCalled();
  });
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(await screen.findByRole("button", { name: "Record invoice" }));
  await user.type(await screen.findByRole("textbox", { name: "Invoice number" }), "INV-10");

  record();
  await waitFor(() => {
    expect(toast.success).toHaveBeenCalled();
  });
  expect(box("Invoice number")).toHaveValue("INV-10");
});

describe("the invoice's expense category", () => {
  it("is required when neither the order nor the settings name one", async () => {
    invoices.createInvoice.mockResolvedValue(invoiceRecord());
    const user = renderCard({ permissions: WITH_FINANCE });
    await fillInvoice(user);
    expect(await screen.findByText(/Finance needs one/)).toBeInTheDocument();
    await user.click(save());
    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(invoices.createInvoice).not.toHaveBeenCalled();

    await pick(user, "Expense category", "5100 Supplies");
    await user.click(save());
    await waitFor(() => {
      expect(invoices.createInvoice).toHaveBeenCalledWith(
        expect.objectContaining({ expense_category_id: EXPENSE_CATEGORY_ID }),
      );
    });
  });

  it.each<[string, RenderOptions]>([
    ["the order names one", { order: { ...BILLABLE, expense_category_id: EXPENSE_CATEGORY_ID } }],
    [
      "the settings name one",
      {
        stub: () => {
          jest
            .mocked(Services.inventorySettings.fetchSettings)
            .mockResolvedValue(
              inventorySettings({ default_expense_category_id: EXPENSE_CATEGORY_ID }),
            );
        },
      },
    ],
  ])("may be left out when %s", async (_why, options) => {
    invoices.createInvoice.mockResolvedValue(invoiceRecord());
    const user = renderCard({ permissions: WITH_FINANCE, ...options });
    await fillInvoice(user);
    expect(await screen.findByText(/Leave it out to use the order's category/)).toBeInTheDocument();
    await user.click(save());

    await waitFor(() => {
      expect(invoices.createInvoice).toHaveBeenCalled();
    });
  });

  it("shows the server's refusal above the form when there is no picker to show it under", async () => {
    const issue = "Choose an expense category, or set a default one in the inventory settings.";
    invoices.createInvoice.mockRejectedValue(refusal("expense_category_id", issue));
    const user = renderCard();
    await fillInvoice(user);
    await user.click(save());

    expect(await screen.findByText(issue)).toBeInTheDocument();
  });
});

describe("correcting an invoice", () => {
  it("lets nothing change while finance holds it, the note included", async () => {
    const user = renderCard({
      saved: [invoiceRecord({ variance_note: "Freight" })],
      permissions: WITH_FINANCE,
    });
    await openEdit(user);

    expect(screen.getByText(/Finance already has this invoice/)).toBeInTheDocument();
    expect(box("Invoice number")).toBeDisabled();
    expect(box("Net amount")).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Payment method" })).toBeDisabled();
    expect(box(NOTE)).toBeDisabled();
    expect(box(NOTE)).toHaveValue("Freight");
    expect(save()).toBeDisabled();
  });

  it("sends the stored note again with a raised amount", async () => {
    const stored = invoiceRecord({
      amount: "3700.00",
      expense_status: null,
      variance_note: "Freight",
    });
    invoices.updateInvoice.mockResolvedValue(stored);
    const user = renderCard({ saved: [stored] });
    await openEdit(user);
    await user.clear(box("Net amount"));
    await user.type(box("Net amount"), "3800");
    expect(box(NOTE)).toHaveValue("Freight");
    await user.click(save());

    await waitFor(() => {
      expect(invoices.updateInvoice).toHaveBeenCalledWith(INVOICE_ID, {
        amount: "3800.00",
        variance_note: "Freight",
      });
    });
  });

  it("shows the note when only the server asks for it, and then sends it", async () => {
    const issue = "The order's invoices exceed the value of the received goods. Say why.";
    const stored = invoiceRecord({ expense_status: null });
    invoices.updateInvoice
      .mockRejectedValueOnce(refusal("variance_note", issue))
      .mockResolvedValue(stored);
    const user = renderCard({ saved: [stored] });
    await openEdit(user);
    await user.clear(box("Net amount"));
    await user.type(box("Net amount"), "2100");
    expect(screen.queryByRole("textbox", { name: NOTE })).not.toBeInTheDocument();
    await user.click(save());
    expect(await screen.findByText(issue)).toBeInTheDocument();
    await user.type(box(NOTE), "Freight");
    await user.click(save());

    await waitFor(() => {
      expect(invoices.updateInvoice).toHaveBeenLastCalledWith(INVOICE_ID, {
        amount: "2100.00",
        variance_note: "Freight",
      });
    });
  });

  it.each(["rejected", "reversed"] as const)(
    "opens a %s invoice again and sends only the change",
    async (expense_status) => {
      invoices.updateInvoice.mockResolvedValue(invoiceRecord({ expense_status }));
      const user = renderCard({ saved: [invoiceRecord({ expense_status })] });
      await openEdit(user);
      expect(screen.getByText(/Finance rejected or reversed this expense/)).toBeInTheDocument();
      await user.clear(box("Net amount"));
      await user.type(box("Net amount"), "1900");
      await user.click(save());

      await waitFor(() => {
        expect(invoices.updateInvoice).toHaveBeenCalledWith(INVOICE_ID, { amount: "1900.00" });
      });
    },
  );

  it("saves a correction without an expense category, although sending needs one", async () => {
    invoices.updateInvoice.mockResolvedValue(invoiceRecord({ expense_status: null }));
    const user = renderCard({
      saved: [invoiceRecord({ expense_status: null })],
      permissions: WITH_FINANCE,
    });
    await openEdit(user);
    expect(await screen.findByText(/Finance needs one/)).toBeInTheDocument();
    await user.clear(box("Invoice number"));
    await user.type(box("Invoice number"), "INV-90");
    await user.click(save());

    await waitFor(() => {
      expect(invoices.updateInvoice).toHaveBeenCalledWith(INVOICE_ID, { invoice_no: "INV-90" });
    });
  });

  it("removes the stored bill", async () => {
    invoices.updateInvoice.mockResolvedValue(invoiceRecord({ expense_status: null }));
    const user = renderCard({
      saved: [invoiceRecord({ expense_status: null, file_id: BILL_FILE_ID })],
    });
    await openEdit(user);
    await user.click(screen.getByRole("button", { name: "Remove Uploaded bill" }));
    await user.click(save());

    await waitFor(() => {
      expect(invoices.updateInvoice).toHaveBeenCalledWith(INVOICE_ID, { file_id: null });
    });
  });
});

it("corrects an invoice past the received value without asking for a note again", async () => {
  // The API asks only when the amount or the note changes.
  const stored = invoiceRecord({ amount: "9000.00", expense_status: null, variance_note: "" });
  invoices.updateInvoice.mockResolvedValue(stored);
  const user = renderCard({ saved: [stored] });
  await openEdit(user);
  await pick(user, "Payment method", "Cash");
  await user.click(save());

  await waitFor(() => {
    expect(invoices.updateInvoice).toHaveBeenCalledWith(INVOICE_ID, { payment_method: "cash" });
  });
});

describe("the invoices list", () => {
  const send = { name: "Send INV-9 to finance" };

  it("says where finance stands, and sends an invoice it does not hold", async () => {
    const user = renderCard({
      saved: [invoiceRecord({ expense_status: null, tax_amount: "340.00" })],
    });
    invoices.sendInvoiceToFinance
      .mockRejectedValueOnce(refusal("expense_category_id", "Choose an expense category."))
      .mockResolvedValue(invoiceRecord());
    expect(await screen.findByText("Not sent to finance")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", send));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/a new expense of 2,340.00/)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Send to finance" }));
    expect(await dialog.findByText("Choose an expense category.")).toBeInTheDocument();
    await waitFor(() => {
      expect(invoices.fetchInvoicePage).toHaveBeenCalledTimes(2);
    });

    invoices.fetchInvoicePage.mockResolvedValue(onePage([invoiceRecord()]));
    await user.click(dialog.getByRole("button", { name: "Send to finance" }));
    expect(await screen.findByText("Submitted")).toBeInTheDocument();
    expect(invoices.sendInvoiceToFinance).toHaveBeenLastCalledWith(INVOICE_ID);
    expect(screen.queryByRole("button", send)).not.toBeInTheDocument();
  });

  it("offers no sending while finance is off", async () => {
    renderCard({
      saved: [invoiceRecord({ expense_status: null })],
      permissions: WITH_FINANCE,
      stub: () => {
        jest
          .mocked(Services.expenseCategories.fetchExpenseCategoryOptions)
          .mockRejectedValue(financeOff());
      },
    });
    expect(await screen.findByRole("button", { name: "Edit INV-9" })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.queryByRole("button", send)).not.toBeInTheDocument();
    });
  });

  it("opens the bill through the invoice, and says when it fails", async () => {
    const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
      // jsdom does not navigate on click.
    });
    const user = renderCard({
      saved: [invoiceRecord({ file_id: BILL_FILE_ID })],
      permissions: ORDER_VIEWER,
    });
    invoices.fetchInvoiceFileUrl
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue("https://files.test/bill");
    await user.click(await screen.findByRole("button", { name: "Open bill INV-9" }));
    expect(await screen.findByText("The bill could not be opened.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open bill INV-9" }));

    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1);
    });
    expect((click.mock.contexts[0] as HTMLAnchorElement).href).toBe("https://files.test/bill");
    expect(invoices.fetchInvoiceFileUrl).toHaveBeenLastCalledWith(INVOICE_ID);
    click.mockRestore();
  });

  it("gives a viewer no way to change one", async () => {
    renderCard({
      saved: [invoiceRecord({ expense_status: null })],
      permissions: ORDER_VIEWER,
      stub: () => {
        jest
          .mocked(Services.purchaseOrders.fetchPurchaseOrderMatch)
          .mockResolvedValue(matchRecord());
      },
    });
    await screen.findByText(USER_LOADED);
    await screen.findByText("INV-9");

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
