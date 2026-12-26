import {
  buildStockItemInput,
  buildStockItemUpdateInput,
  defaultStockItemFormValues,
  hasStock,
  isBelowReorder,
  isTransferTarget,
  recordToStockItemFormValues,
} from "../stock-items-helper";
import { stockItemFormSchema } from "../stock-items.schema";
import { stockItemRecord, targetItemRecord } from "./stock-items-fixtures";

const VALUES = {
  ...defaultStockItemFormValues(),
  name: "A4 paper",
  unit: "ream",
  campus_id: "campus",
};

describe("the stock item form's bodies", () => {
  it("sends no opening field for an item without opening stock", () => {
    expect(buildStockItemInput({ ...VALUES, opening_quantity: "0.00" })).toEqual({
      name: "A4 paper",
      sku: "",
      asset_category_id: null,
      unit: "ream",
      campus_id: "campus",
      storage_location: "",
      reorder_level: "0",
    });
  });

  it("sends the opening quantity as typed, and its cost only when there is one", () => {
    const withQuantity = { ...VALUES, opening_quantity: " 40.50 " };

    expect(buildStockItemInput(withQuantity)).toEqual(
      expect.objectContaining({ opening_quantity: "40.50" }),
    );
    expect(buildStockItemInput(withQuantity)).not.toHaveProperty("opening_unit_cost");
    expect(buildStockItemInput({ ...withQuantity, opening_unit_cost: "900" })).toEqual(
      expect.objectContaining({ opening_quantity: "40.50", opening_unit_cost: "900" }),
    );
  });

  it("patches only what changed, and never the campus or the opening stock", () => {
    const initial = recordToStockItemFormValues(stockItemRecord());
    const next = {
      ...initial,
      storage_location: "",
      reorder_level: "",
      campus_id: "other",
      opening_quantity: "5",
    };

    expect(buildStockItemUpdateInput(next, initial)).toEqual({
      storage_location: "",
      reorder_level: "0",
    });
  });

  it("reads an item stored without its optional fields as blanks", () => {
    const record = stockItemRecord({
      sku: undefined,
      storage_location: undefined,
      reorder_level: undefined,
    });

    expect(recordToStockItemFormValues(record)).toEqual(
      expect.objectContaining({ sku: "", storage_location: "", reorder_level: "" }),
    );
  });
});

describe("the stock item form's schema", () => {
  it.each([
    ["a blank name", { name: " " }, "name", "required"],
    ["a name past the column", { name: "a".repeat(151) }, "name", "tooLong"],
    ["a blank unit", { unit: "" }, "unit", "required"],
    ["no campus", { campus_id: "" }, "campus_id", "required"],
    [
      "a reorder level finer than the column",
      { reorder_level: "1.005" },
      "reorder_level",
      "quantityInvalid",
    ],
    [
      "a negative opening quantity",
      { opening_quantity: "-1" },
      "opening_quantity",
      "quantityInvalid",
    ],
    [
      "a malformed cost",
      { opening_quantity: "1", opening_unit_cost: "9,00" },
      "opening_unit_cost",
      "amountInvalid",
    ],
    [
      "a cost without a quantity",
      { opening_unit_cost: "900" },
      "opening_unit_cost",
      "costWithoutQuantity",
    ],
    [
      "a cost for a quantity of 0",
      { opening_quantity: "0", opening_unit_cost: "900" },
      "opening_unit_cost",
      "costWithoutQuantity",
    ],
  ])("refuses %s", (_case, change, field, message) => {
    const result = stockItemFormSchema.safeParse({ ...VALUES, ...change });

    expect(result.error?.issues.map((issue) => [issue.path[0], issue.message])).toEqual([
      [field, message],
    ]);
  });

  it("takes an item with only what is required", () => {
    expect(stockItemFormSchema.safeParse(VALUES).success).toBe(true);
  });
});

describe("the balance", () => {
  it.each([
    ["40.50", "10.00", false],
    ["10.00", "10.00", true],
    ["9.99", "10.00", true],
    // As text "9" sorts after "10".
    ["9.00", "10.00", true],
    ["0.00", undefined, true],
    ["-3.00", "0.00", true],
  ])("%s against a reorder level of %s is low: %s", (current_quantity, reorder_level, isLow) => {
    expect(isBelowReorder({ current_quantity, reorder_level })).toBe(isLow);
  });

  it.each([
    ["0.00", false],
    ["0.01", true],
    ["-3.00", false],
  ])("%s is stock to hand out: %s", (current_quantity, expected) => {
    expect(hasStock({ current_quantity })).toBe(expected);
  });
});

describe("the items a transfer may go to", () => {
  const item = stockItemRecord();

  it.each([
    ["the same SKU in another case", { sku: "pap-a4" }, true],
    ["a longer SKU", { sku: "PAP-A4-80" }, false],
    ["another unit", { unit: "box" }, false],
    ["the same campus", { campus_id: item.campus_id }, false],
    ["an inactive item", { status: "inactive" as const }, false],
  ])("%s: %s", (_case, change, expected) => {
    expect(isTransferTarget(targetItemRecord(change), item)).toBe(expected);
  });

  it("matches no item by a blank SKU", () => {
    expect(isTransferTarget(targetItemRecord({ sku: "" }), stockItemRecord({ sku: "" }))).toBe(
      false,
    );
  });
});
