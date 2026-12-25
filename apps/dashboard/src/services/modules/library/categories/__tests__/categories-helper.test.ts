import {
  categoryRecord,
  FICTION_ID,
  URDU_ID,
  urduCategory,
} from "../../__tests__/library-fixtures";
import {
  buildCategoryInput,
  buildCategoryUpdate,
  categoryOptions,
  categoryPaths,
  parentChoices,
  recordToCategoryFormValues,
} from "../categories-helper";

describe("categories helper", () => {
  it("names each category by its full path, sorted", () => {
    const poetry = categoryRecord({ id: "p1", name: "Drama" });

    expect(categoryOptions([urduCategory(), categoryRecord(), poetry])).toEqual([
      { id: "p1", name: "Drama" },
      { id: FICTION_ID, name: "Fiction" },
      { id: URDU_ID, name: "Fiction › Urdu novels" },
    ]);
  });

  it("stops at a parent that loops back or is missing", () => {
    const looped = categoryRecord({ parent_id: URDU_ID });
    const orphan = categoryRecord({ id: "o1", name: "Orphan", parent_id: "gone" });

    expect(categoryPaths([looped, urduCategory(), orphan]).get(FICTION_ID)).toBe(
      "Urdu novels › Fiction",
    );
    expect(categoryPaths([orphan]).get("o1")).toBe("Orphan");
  });

  it("never offers a category itself or one below it as its parent", () => {
    const all = [categoryRecord(), urduCategory(), categoryRecord({ id: "d1", name: "Drama" })];

    expect(parentChoices(all, FICTION_ID).map((option) => option.id)).toEqual(["d1"]);
    expect(parentChoices(all, undefined)).toHaveLength(3);
  });

  it("sends a cleared description as an empty string and no parent as null", () => {
    const values = recordToCategoryFormValues(urduCategory());

    expect(buildCategoryInput({ ...values, name: " Urdu ", parent_id: "" })).toEqual({
      name: "Urdu",
      parent_id: null,
      description: "",
    });
  });

  it("an edit sends only the changed fields, so the parent stays where it is", () => {
    const record = urduCategory();
    const values = recordToCategoryFormValues(record);

    expect(buildCategoryUpdate({ ...values, description: "In Urdu" }, record)).toEqual({
      description: "In Urdu",
    });
    expect(buildCategoryUpdate({ ...values, parent_id: "" }, record)).toEqual({ parent_id: null });
    expect(buildCategoryUpdate({ ...values, name: " Urdu novels " }, record)).toEqual({});
  });
});
