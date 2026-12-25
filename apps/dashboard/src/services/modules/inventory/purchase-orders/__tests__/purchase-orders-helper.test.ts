import { ApiError } from "@schoolhub/api-client";

import { buildUser } from "@/test-utils";
import { PURCHASE_ORDER_STATUSES } from "../purchase-orders-constant";
import {
  buildOrderInput,
  buildOrderUpdateInput,
  buildReceiveInput,
  canDecideOrder,
  emptyOrderLine,
  isOrderActionAllowed,
  lineTotal,
  orderErrorFields,
  orderToFormValues,
  orderToReceiveValues,
  orderTotals,
  remainingQuantity,
  withLineTotalErrors,
  withReceiveLineErrors,
  type PurchaseOrderAction,
} from "../purchase-orders-helper";
import {
  ASSET_CATEGORY_ID,
  ASSET_LINE_ID,
  assetLine,
  ORDER_VERSION,
  orderRecord,
  OTHER_USER_ID,
  STOCK_ITEM_ID,
  STOCK_LINE_ID,
  stockLine,
} from "./purchase-orders-fixtures";

function refusedField(field: string) {
  return new ApiError({
    code: "domain_rule_violation",
    message: "Refused.",
    status: 422,
    url: "/purchase-orders",
    details: [{ field, issue: "Refused." }],
  });
}

const fieldOf = (error: unknown) => (error as ApiError).details[0]?.field;

describe("what an order's status allows", () => {
  it.each<[PurchaseOrderAction, string[]]>([
    ["edit", ["draft"]],
    ["submit", ["draft"]],
    ["decide", ["pending_approval"]],
    ["order", ["approved"]],
    ["cancel", ["draft", "pending_approval", "approved", "ordered"]],
    ["receive", ["ordered", "partially_received"]],
    ["close", ["partially_received"]],
    ["bill", ["partially_received", "received", "closed_short"]],
    ["print", ["approved", "ordered", "partially_received", "received", "closed_short"]],
  ])("offers %s only from its own statuses", (action, statuses) => {
    expect(
      PURCHASE_ORDER_STATUSES.filter((status) => isOrderActionAllowed(action, status)),
    ).toEqual(statuses);
  });
});

describe("who may decide on an order", () => {
  const approver = buildUser(["inventory.purchase-order.approve"]);
  const waiting = orderRecord({ status: "pending_approval", submitted_by: OTHER_USER_ID });

  it("offers the decision to an approver who neither wrote nor sent it", () => {
    expect(canDecideOrder(waiting, approver)).toBe(true);
  });

  it.each([
    ["its creator", { ...waiting, created_by: approver.id }, approver],
    ["its submitter", { ...waiting, submitted_by: approver.id }, approver],
    ["a user without the key", waiting, buildUser(["inventory.purchase-order.view"])],
    ["an unknown user", waiting, undefined],
    ["an approver of a draft", { ...waiting, status: "draft" as const }, approver],
  ])("hides it from %s", (_who, order, user) => {
    expect(canDecideOrder(order, user)).toBe(false);
  });
});

describe("an order's amounts", () => {
  it("multiplies a line and adds the order up in hundredths", () => {
    const lines = [
      { quantity: "3", unit_price: "0.10" },
      { quantity: "1.5", unit_price: "0.33" },
    ];

    expect(lineTotal({ quantity: "1.5", unit_price: "0.33" })).toBe("0.50");
    expect(orderTotals({ tax_amount: "0.05", lines })).toEqual({
      subtotal: "0.80",
      tax: "0.05",
      total: "0.85",
    });
  });

  it("counts an unfinished line and a blank tax as nothing", () => {
    expect(lineTotal({ quantity: "", unit_price: "5" })).toBeNull();
    expect(lineTotal({ quantity: "5", unit_price: "x" })).toBeNull();
    expect(orderTotals({ tax_amount: "", lines: [{ quantity: "", unit_price: "5" }] }).total).toBe(
      "0.00",
    );
  });

  it("owes what was ordered less what arrived, never less than nothing", () => {
    expect(remainingQuantity({ quantity: "10.00", received_quantity: "7.50" })).toBe("2.50");
    expect(remainingQuantity({ quantity: "1.00", received_quantity: "2.00" })).toBe("0.00");
  });
});

describe("the order form's body", () => {
  const values = orderToFormValues(orderRecord());

  it("shows an asset's quantity as a whole number", () => {
    expect(values.lines.map((line) => line.quantity)).toEqual(["10.00", "3"]);
  });

  it("sends each line with its own type's keys, blanks as none, and no total", () => {
    expect(
      buildOrderInput({ ...values, expected_date: "", tax_amount: "", notes: " Soon " }),
    ).toEqual({
      supplier_id: values.supplier_id,
      campus_id: values.campus_id,
      expense_category_id: null,
      expected_date: null,
      tax_amount: "0.00",
      notes: "Soon",
      lines: [
        {
          item_type: "stock_item",
          stock_item_id: STOCK_ITEM_ID,
          quantity: "10.00",
          unit_price: "450.50",
        },
        {
          item_type: "asset",
          asset_category_id: ASSET_CATEGORY_ID,
          description: "Dell Latitude",
          quantity: "3.00",
          unit_price: "150000.00",
        },
      ],
    });
  });

  it("leaves the lines out of an edit that kept them", () => {
    const sameAmount = values.lines.map((line) => ({
      ...line,
      quantity: line.quantity.replace(".00", ""),
    }));

    expect(buildOrderUpdateInput({ ...values, notes: "Soon", lines: sameAmount }, values)).toEqual({
      notes: "Soon",
    });
  });

  it("sends every line once one of them changed", () => {
    const [first, second] = values.lines;
    if (!first || !second) throw new Error("the fixture has two lines");

    const changes = buildOrderUpdateInput(
      { ...values, lines: [first, { ...second, quantity: "4" }] },
      values,
    );

    expect(Object.keys(changes)).toEqual(["lines"]);
    expect(changes.lines).toHaveLength(2);
  });

  it("names an error path for each input on screen", () => {
    const fields = orderErrorFields([emptyOrderLine("stock_item"), emptyOrderLine("asset")]);

    expect(fields).toEqual(
      expect.arrayContaining(["supplier_id", "lines.0.stock_item_id", "lines.1.description"]),
    );
    expect(fields).not.toContain("lines.0.description");
    expect(fields).not.toContain("lines.1.stock_item_id");
  });

  it("shows a refused line total under the price, and leaves other fields alone", () => {
    expect(fieldOf(withLineTotalErrors(refusedField("lines.3.line_total")))).toBe(
      "lines.3.unit_price",
    );
    expect(fieldOf(withLineTotalErrors(refusedField("campus_id")))).toBe("campus_id");
  });
});

describe("the receive form", () => {
  const order = orderRecord({
    lines: [
      stockLine({ received_quantity: "10.00" }),
      assetLine({ received_quantity: "1.00" }),
      stockLine({ id: "line-3", received_quantity: "8.00" }),
    ],
  });

  it("starts each line at what is still owed, without the lines that are complete", () => {
    expect(orderToReceiveValues(order).updated_at).toBe(ORDER_VERSION);
    expect(orderToReceiveValues(order).lines).toEqual([
      { line_id: ASSET_LINE_ID, item_type: "asset", remaining: "2.00", quantity: "2" },
      { line_id: "line-3", item_type: "stock_item", remaining: "2.00", quantity: "2.00" },
    ]);
  });

  it("sends only what arrived, and puts a refusal back under the line it names", () => {
    const values = {
      updated_at: ORDER_VERSION,
      received_on: "2026-12-20",
      delivery_note_no: " DN-1 ",
      lines: [
        { line_id: "a", item_type: "stock_item" as const, remaining: "5.00", quantity: "" },
        { line_id: "b", item_type: "stock_item" as const, remaining: "5.00", quantity: "0" },
        {
          line_id: STOCK_LINE_ID,
          item_type: "stock_item" as const,
          remaining: "5.00",
          quantity: "4",
        },
      ],
    };

    expect(buildReceiveInput(values)).toEqual({
      updated_at: ORDER_VERSION,
      received_on: "2026-12-20",
      delivery_note_no: "DN-1",
      lines: [{ id: STOCK_LINE_ID, quantity: "4.00" }],
    });
    expect(fieldOf(withReceiveLineErrors(refusedField("lines.0.id"), values))).toBe(
      "lines.2.quantity",
    );
    expect(fieldOf(withReceiveLineErrors(refusedField("received_on"), values))).toBe("received_on");
    expect(fieldOf(withReceiveLineErrors(refusedField("lines.9.id"), values))).toBe("lines.9.id");
  });
});
