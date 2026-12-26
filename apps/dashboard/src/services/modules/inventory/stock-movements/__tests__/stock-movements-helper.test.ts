import {
  buildStockMovementInput,
  buildStockTransferInput,
  defaultStockMovementFormValues,
  defaultStockTransferFormValues,
} from "../stock-movements-helper";
import {
  createStockMovementFormSchema,
  createStockTransferFormSchema,
  STOCK_MOVEMENT_FORM_MESSAGE_KEYS,
  STOCK_TRANSFER_FORM_MESSAGE_KEYS,
} from "../stock-movements.schema";

const MOVEMENT = { ...defaultStockMovementFormValues(), quantity: " 5.50 " };
const TRANSFER = { ...defaultStockTransferFormValues(), to_item_id: "target", quantity: "2" };

function messages(
  schema: ReturnType<typeof createStockMovementFormSchema | typeof createStockTransferFormSchema>,
  values: object,
) {
  return schema.safeParse(values).error?.issues.map((issue) => [issue.path[0], issue.message]);
}

describe("the movement form", () => {
  it("sends the quantity as typed and no staff member when none is chosen", () => {
    expect(buildStockMovementInput("item", "issue_out", MOVEMENT)).toEqual({
      stock_item_id: "item",
      movement_type: "issue_out",
      quantity: "5.50",
      issued_to_staff_id: null,
      reference: "",
    });
  });

  const issue = createStockMovementFormSchema(STOCK_MOVEMENT_FORM_MESSAGE_KEYS, "9.50");

  it.each([
    ["", "quantityInvalid"],
    ["0", "quantityInvalid"],
    ["-1", "quantityInvalid"],
    ["1.005", "quantityInvalid"],
    ["9.51", "aboveBalance"],
    // As text "10" sorts before "9.50".
    ["10", "aboveBalance"],
  ])("refuses to issue a quantity of '%s'", (quantity, message) => {
    expect(messages(issue, { ...MOVEMENT, quantity })).toEqual([["quantity", message]]);
  });

  it("issues the whole balance, and takes back more than it", () => {
    const back = createStockMovementFormSchema(STOCK_MOVEMENT_FORM_MESSAGE_KEYS, undefined);

    expect(messages(issue, { ...MOVEMENT, quantity: "9.50" })).toBeUndefined();
    expect(messages(back, { ...MOVEMENT, quantity: "100" })).toBeUndefined();
  });

  it("refuses a reference past the column", () => {
    expect(messages(issue, { ...MOVEMENT, reference: "a".repeat(151) })).toEqual([
      ["reference", "tooLong"],
    ]);
  });
});

describe("the transfer form", () => {
  const schema = createStockTransferFormSchema(STOCK_TRANSFER_FORM_MESSAGE_KEYS, "9.50");

  it("sends both items and the reason", () => {
    expect(buildStockTransferInput("item", { ...TRANSFER, reason: " Short there " })).toEqual({
      from_item_id: "item",
      to_item_id: "target",
      quantity: "2",
      reason: "Short there",
    });
  });

  it.each([
    ["no item to transfer to", { to_item_id: "" }, "to_item_id", "targetRequired"],
    ["more than the balance", { quantity: "9.51" }, "quantity", "aboveBalance"],
    ["a reason past the limit", { reason: "a".repeat(501) }, "reason", "tooLong"],
  ])("refuses %s", (_case, change, field, message) => {
    expect(messages(schema, { ...TRANSFER, ...change })).toEqual([[field, message]]);
  });
});
