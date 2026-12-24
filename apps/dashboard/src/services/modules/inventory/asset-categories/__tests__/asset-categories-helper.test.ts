import {
  buildAssetCategoryUpdateInput,
  buildCategoryTree,
  parentOptions,
  recordToAssetCategoryFormValues,
} from "../asset-categories-helper";
import { assetCategoryFormSchema } from "../asset-categories.schema";
import type { AssetCategoryNode } from "../asset-categories-type";
import { CATEGORIES, categoryRecord, CHAIRS_ID, FURNITURE_ID } from "./asset-categories-fixtures";

/** The tree as nested `[name, children]` pairs. */
function outline(nodes: AssetCategoryNode[]): unknown[] {
  return nodes.map((node) => [node.record.name, outline(node.children)]);
}

describe("buildCategoryTree", () => {
  it("nests a child listed before its parent", () => {
    expect(outline(buildCategoryTree(CATEGORIES))).toEqual([
      ["Furniture", [["Chairs", [["Stools", []]]]]],
      ["Vehicles", []],
    ]);
  });

  it("shows a category whose parent was not loaded at the top level", () => {
    const withoutFurniture = CATEGORIES.filter((record) => record.id !== FURNITURE_ID);

    expect(outline(buildCategoryTree(withoutFurniture))).toEqual([
      ["Chairs", [["Stools", []]]],
      ["Vehicles", []],
    ]);
  });
});

describe("parentOptions", () => {
  it("leaves out the category and everything under it", () => {
    expect(parentOptions(CATEGORIES, FURNITURE_ID).map((option) => option.name)).toEqual([
      "Vehicles",
    ]);
    expect(parentOptions(CATEGORIES, CHAIRS_ID).map((option) => option.name)).toEqual([
      "Furniture",
      "Vehicles",
    ]);
  });

  it("names every category by its path for a new one", () => {
    expect(parentOptions(CATEGORIES).map((option) => option.name)).toEqual([
      "Furniture",
      "Furniture / Chairs",
      "Furniture / Chairs / Stools",
      "Vehicles",
    ]);
  });
});

describe("buildAssetCategoryUpdateInput", () => {
  it("sends a move to the top level and a cleared rate as null, and nothing else", () => {
    const record = categoryRecord({ parent_id: CHAIRS_ID, depreciation_rate: "10.00" });
    const values = {
      ...recordToAssetCategoryFormValues(record),
      parent_id: "",
      depreciation_rate: "",
    };

    expect(buildAssetCategoryUpdateInput(values, record)).toEqual({
      parent_id: null,
      depreciation_rate: null,
    });
  });
});

describe("asset category form schema", () => {
  const values = { name: "Chairs", parent_id: "" };

  it.each(["", "0", "12.5", "99.99", "100", "100.00"])("takes the rate %p", (rate) => {
    expect(assetCategoryFormSchema.safeParse({ ...values, depreciation_rate: rate }).success).toBe(
      true,
    );
  });

  it.each(["-1", "100.01", "101", "1.234", "ten"])("refuses the rate %p", (rate) => {
    const result = assetCategoryFormSchema.safeParse({ ...values, depreciation_rate: rate });

    expect(result.error?.issues.map((issue) => issue.message)).toEqual(["rateInvalid"]);
  });
});
