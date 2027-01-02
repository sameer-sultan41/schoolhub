import {
  createPurchaseOrderFormSchema,
  createPlaceOrderFormSchema,
  createReceiveFormSchema,
  PLACE_ORDER_FORM_MESSAGE_KEYS,
  PURCHASE_ORDER_FORM_MESSAGE_KEYS,
  RECEIVE_FORM_MESSAGE_KEYS,
  type PurchaseOrderLineFormValues,
  type ReceiveFormValues,
} from "../purchase-orders.schema";
import { emptyOrderLine, orderToFormValues } from "../purchase-orders-helper";
import { orderRecord } from "./purchase-orders-fixtures";

const orderSchema = createPurchaseOrderFormSchema(PURCHASE_ORDER_FORM_MESSAGE_KEYS);
const order = orderToFormValues(orderRecord());
const [stock, asset] = order.lines;
if (!stock || !asset) throw new Error("the fixture has two lines");

/** Each refusal as `path: message`. */
function issues(result: ReturnType<typeof orderSchema.safeParse>) {
  return (result.error?.issues ?? []).map((issue) => `${issue.path.join(".")}: ${issue.message}`);
}

const lineIssues = (line: PurchaseOrderLineFormValues) =>
  issues(orderSchema.safeParse({ ...order, lines: [line] }));

describe("the order form's schema", () => {
  it("takes a complete order, and one without lines", () => {
    expect(issues(orderSchema.safeParse(order))).toEqual([]);
    expect(issues(orderSchema.safeParse({ ...order, lines: [] }))).toEqual([]);
  });

  it.each(["0", "201", "1.5", "2.00", ""])("refuses %j assets on a line", (quantity) => {
    expect(lineIssues({ ...asset, quantity })).toEqual(["lines.0.quantity: assetQuantityInvalid"]);
  });

  it("takes 200 assets on a line", () => {
    expect(lineIssues({ ...asset, quantity: "200" })).toEqual([]);
  });

  it.each(["0", "0.00", "", "1.234"])("refuses %j of a stock item", (quantity) => {
    expect(lineIssues({ ...stock, quantity })).toEqual(["lines.0.quantity: quantityInvalid"]);
  });

  it("asks for what each kind of line needs", () => {
    expect(lineIssues({ ...emptyOrderLine("stock_item"), quantity: "1", unit_price: "1" })).toEqual(
      ["lines.0.stock_item_id: required"],
    );
    expect(lineIssues({ ...emptyOrderLine("asset"), quantity: "1", unit_price: "1" })).toEqual([
      "lines.0.asset_category_id: required",
      "lines.0.description: required",
    ]);
  });

  it("refuses a price that is no amount", () => {
    expect(lineIssues({ ...stock, unit_price: "x" })).toContain(
      "lines.0.unit_price: amountInvalid",
    );
  });

  it("refuses a stock item on a second line", () => {
    expect(issues(orderSchema.safeParse({ ...order, lines: [stock, asset, stock] }))).toEqual([
      "lines.2.stock_item_id: listedTwice",
    ]);
  });
});

describe("the schema of marking an order as ordered", () => {
  const TODAY = "2026-12-25";

  it.each([
    ["a day before today", "2026-12-20", TODAY, []],
    ["today", TODAY, TODAY, []],
    ["tomorrow", "2026-12-26", TODAY, ["future"]],
    ["no date", "", TODAY, ["dateInvalid"]],
    ["no date while the school's date is unknown", "", undefined, []],
    ["any day while the school's date is unknown", "2999-01-01", undefined, []],
  ])("judges %s", (_what, order_date, today, expected) => {
    const schema = createPlaceOrderFormSchema(PLACE_ORDER_FORM_MESSAGE_KEYS, today);

    const issues = schema.safeParse({ order_date }).error?.issues ?? [];

    expect(issues.map((issue) => issue.message)).toEqual(expected);
  });
});

describe("the receive form's schema", () => {
  const values: ReceiveFormValues = {
    updated_at: "2026-12-01T09:00:00Z",
    received_on: "2026-12-20",
    delivery_note_no: "",
    lines: [
      { line_id: "a", item_type: "stock_item", remaining: "2.50", quantity: "2.50" },
      { line_id: "b", item_type: "asset", remaining: "600.00", quantity: "" },
    ],
  };
  const receiveIssues = (
    overrides: Partial<ReceiveFormValues>,
    today: string | undefined = "2026-12-25",
  ) =>
    (
      createReceiveFormSchema(RECEIVE_FORM_MESSAGE_KEYS, {
        today,
        orderDate: "2026-12-10",
      }).safeParse({ ...values, ...overrides }).error?.issues ?? []
    ).map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  const quantities = (first: string, second: string) => ({
    lines: values.lines.map((line, index) => ({ ...line, quantity: index === 0 ? first : second })),
  });

  it("takes all that is owed, with a line that did not arrive", () => {
    expect(receiveIssues({})).toEqual([]);
  });

  it.each([
    ["2026-12-26", "future"],
    ["2026-12-09", "beforeOrdered"],
    ["", "dateInvalid"],
  ])("refuses a delivery on %j", (received_on, message) => {
    expect(receiveIssues({ received_on })).toContain(`received_on: ${message}`);
  });

  it("leaves a future date to the server while the school's date is unknown", () => {
    const schema = createReceiveFormSchema(RECEIVE_FORM_MESSAGE_KEYS, {
      today: undefined,
      orderDate: null,
    });

    expect(schema.safeParse({ ...values, received_on: "2999-01-01" }).success).toBe(true);
  });

  it.each([
    ["more than is owed", "2.51", "", "lines.0.quantity: overRemaining"],
    ["no number", "x", "", "lines.0.quantity: quantityInvalid"],
    ["part of an asset", "1", "1.5", "lines.1.quantity: assetQuantityInvalid"],
    ["nothing at all", "", "0", "lines.0.quantity: nothingReceived"],
    ["501 assets", "1", "501", "lines.1.quantity: tooManyAssets"],
  ])("refuses %s", (_what, first, second, expected) => {
    expect(receiveIssues(quantities(first, second))).toEqual([expected]);
  });

  it("takes 500 assets in one receipt", () => {
    expect(receiveIssues(quantities("1", "500"))).toEqual([]);
  });
});
