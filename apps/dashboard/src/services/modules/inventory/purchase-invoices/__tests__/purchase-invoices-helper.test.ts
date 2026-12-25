import {
  billedWithout,
  buildInvoiceInput,
  buildInvoiceUpdateInput,
  defaultInvoiceFormValues,
  hasLiveExpense,
  invoiceToFormValues,
  invoiceTotal,
  isOverReceived,
} from "../purchase-invoices-helper";
import {
  createPurchaseInvoiceFormSchema,
  PURCHASE_INVOICE_FORM_MESSAGE_KEYS,
  type PurchaseInvoiceFormRules,
} from "../purchase-invoices.schema";
import { invoiceRecord } from "./purchase-invoices-fixtures";

const match = { billed: "2000.00", received: "3604.00" };

describe("hasLiveExpense", () => {
  it.each([
    ["submitted", true],
    ["approved", true],
    ["paid", true],
    ["rejected", false],
    ["reversed", false],
    [null, false],
  ] as const)("reads an expense that is %s as live: %s", (expense_status, expected) => {
    expect(hasLiveExpense({ expense_status })).toBe(expected);
  });
});

describe("billing past what was received", () => {
  it("adds the bill to the order's others and compares it with the received value", () => {
    const billed = billedWithout(match, undefined);

    expect(isOverReceived("1604.00", billed)).toBe(false);
    expect(isOverReceived("1604.01", billed)).toBe(true);
  });

  it("does not count an invoice against itself when it is corrected", () => {
    const billed = billedWithout(match, invoiceRecord({ amount: "2000.00" }));

    expect(billed).toEqual({ others: "0.00", received: "3604.00" });
    expect(isOverReceived("3604.00", billed)).toBe(false);
  });

  it("says nothing while the match or the amount is unknown", () => {
    expect(billedWithout(undefined, undefined)).toBeUndefined();
    expect(isOverReceived("9999", undefined)).toBe(false);
    expect(isOverReceived("", billedWithout(match, undefined))).toBe(false);
  });

  it("never reads the others as less than nothing", () => {
    expect(billedWithout({ ...match, billed: "0.00" }, { amount: "5.00" })?.others).toBe("0.00");
  });
});

it("adds the tax to what finance is sent", () => {
  expect(invoiceTotal({ amount: "2000.10", tax_amount: "340.20" })).toBe("2340.30");
  expect(invoiceTotal({ amount: "2000.10" })).toBe("2000.10");
});

describe("the invoice form's body", () => {
  it("sends blanks as none", () => {
    expect(
      buildInvoiceInput("order-1", {
        ...defaultInvoiceFormValues(),
        invoice_no: " INV-9 ",
        invoice_date: "2026-12-21",
        amount: "2000",
      }),
    ).toEqual({
      purchase_order_id: "order-1",
      invoice_no: "INV-9",
      invoice_date: "2026-12-21",
      amount: "2000.00",
      tax_amount: "0.00",
      payment_method: null,
      expense_category_id: null,
      file_id: null,
      variance_note: "",
    });
  });

  it("sends only what a correction changed, a cleared value included", () => {
    const initial = invoiceToFormValues(
      invoiceRecord({ payment_method: "cash", variance_note: "Freight" }),
    );

    expect(
      buildInvoiceUpdateInput(
        { ...initial, amount: "2000", payment_method: "", variance_note: "" },
        initial,
      ),
    ).toEqual({ payment_method: null, variance_note: "" });
  });

  it("sends the unchanged note with a raised amount, or once the server asked for it", () => {
    const initial = invoiceToFormValues(invoiceRecord({ variance_note: "Freight" }));
    const raised = { ...initial, amount: "2000.01" };
    const lowered = { ...initial, amount: "1999.99" };

    expect(buildInvoiceUpdateInput(raised, initial)).toEqual({
      amount: "2000.01",
      variance_note: "Freight",
    });
    expect(buildInvoiceUpdateInput(lowered, initial)).toEqual({ amount: "1999.99" });
    expect(buildInvoiceUpdateInput(lowered, initial, true)).toEqual({
      amount: "1999.99",
      variance_note: "Freight",
    });
    const unexplained = { ...initial, variance_note: "" };
    expect(
      buildInvoiceUpdateInput({ ...unexplained, amount: "2000.01" }, unexplained, true),
    ).toEqual({ amount: "2000.01" });
  });
});

describe("the invoice form's schema", () => {
  const values = {
    ...defaultInvoiceFormValues(),
    invoice_no: "INV-9",
    invoice_date: "2026-12-21",
    amount: "2000",
  };
  const rules: PurchaseInvoiceFormRules = {
    today: "2026-12-25",
    isCategoryRequired: false,
    billed: billedWithout(match, undefined),
  };
  const issues = (
    overrides: Partial<typeof values>,
    ruleOverrides: Partial<PurchaseInvoiceFormRules> = {},
  ) =>
    (
      createPurchaseInvoiceFormSchema(PURCHASE_INVOICE_FORM_MESSAGE_KEYS, {
        ...rules,
        ...ruleOverrides,
      }).safeParse({ ...values, ...overrides }).error?.issues ?? []
    ).map((issue) => `${issue.path.join(".")}: ${issue.message}`);

  it.each([
    ["no number", { invoice_no: " " }, "invoice_no: required"],
    ["a date to come", { invoice_date: "2026-12-26" }, "invoice_date: future"],
    ["no date", { invoice_date: "" }, "invoice_date: dateInvalid"],
    ["a zero amount", { amount: "0.00" }, "amount: netInvalid"],
    ["a tax that is no amount", { tax_amount: "x" }, "tax_amount: amountInvalid"],
  ])("refuses %s", (_what, overrides, expected) => {
    expect(issues({ amount: "100", ...overrides })).toContain(expected);
  });

  it("asks for a note only past the received value", () => {
    expect(issues({ amount: "1604.00" })).toEqual([]);
    expect(issues({ amount: "1604.01" })).toEqual(["variance_note: noteRequired"]);
    expect(issues({ amount: "1604.01", variance_note: "Freight" })).toEqual([]);
  });

  it("asks for a correction's note only when the amount or the note changes", () => {
    const stored = { amount: "1700.00", variance_note: "Freight" };
    const over = { amount: "1700", variance_note: "Freight" };

    expect(issues({ ...over, invoice_no: "INV-10" }, { stored })).toEqual([]);
    expect(issues({ ...over, variance_note: "" }, { stored })).toEqual([
      "variance_note: noteRequired",
    ]);
    const unexplained = { ...stored, variance_note: "" };
    expect(issues({ ...over, variance_note: "" }, { stored: unexplained })).toEqual([]);
    expect(issues({ amount: "1701", variance_note: "" }, { stored: unexplained })).toEqual([
      "variance_note: noteRequired",
    ]);
  });

  it("asks for a category only when nothing else names one", () => {
    expect(issues({ amount: "100" })).toEqual([]);
    expect(issues({ amount: "100" }, { isCategoryRequired: true })).toEqual([
      "expense_category_id: required",
    ]);
  });

  it("leaves a future date to the server while the school's date is unknown", () => {
    expect(issues({ amount: "100", invoice_date: "2999-01-01" }, { today: undefined })).toEqual([]);
  });
});
