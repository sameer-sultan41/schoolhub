import { changedFields } from "@/lib/helpers";
import { CATEGORY_PATH_SEPARATOR } from "./categories-constant";
import type { CategoryFormValues } from "./categories.schema";
import type {
  BookCategoryInput,
  BookCategoryRecord,
  BookCategoryUpdateInput,
} from "./categories-type";

/** The book categories' pure helpers: plain data in, plain data out. */

/** The ids from `category` up to its top level, itself first. Stops at a repeated id. */
function lineage(
  category: BookCategoryRecord,
  byId: ReadonlyMap<string, BookCategoryRecord>,
): BookCategoryRecord[] {
  const chain: BookCategoryRecord[] = [];
  let current: BookCategoryRecord | undefined = category;
  while (current && !chain.includes(current)) {
    chain.push(current);
    current = current.parent_id ? byId.get(current.parent_id) : undefined;
  }
  return chain;
}

/** Each category's id -> its full path, top level first, so two "Urdu" subcategories differ. */
export function categoryPaths(categories: readonly BookCategoryRecord[]): Map<string, string> {
  const byId = new Map(categories.map((category) => [category.id, category]));
  return new Map(
    categories.map((category) => [
      category.id,
      lineage(category, byId)
        .map((item) => item.name)
        .reverse()
        .join(CATEGORY_PATH_SEPARATOR),
    ]),
  );
}

/** The categories as picker options, named by path and sorted by it. */
export function categoryOptions(
  categories: readonly BookCategoryRecord[],
): { id: string; name: string }[] {
  return [...categoryPaths(categories)]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The categories `editedId` may move under: never itself or one below it, which the API
 * refuses. With no `editedId` (a new category), all of them. */
export function parentChoices(
  categories: readonly BookCategoryRecord[],
  editedId: string | undefined,
): { id: string; name: string }[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  return categoryOptions(categories).filter(({ id }) => {
    const category = byId.get(id);
    return !category || !lineage(category, byId).some((item) => item.id === editedId);
  });
}

export function defaultCategoryFormValues(): CategoryFormValues {
  return { name: "", parent_id: "", description: "" };
}

export function recordToCategoryFormValues(record: BookCategoryRecord): CategoryFormValues {
  return {
    name: record.name,
    parent_id: record.parent_id ?? "",
    description: record.description ?? "",
  };
}

/** Every field goes out, blanks included: a cleared description is `""`, no parent is null. */
export function buildCategoryInput(values: CategoryFormValues): BookCategoryInput {
  return {
    name: values.name.trim(),
    parent_id: values.parent_id || null,
    description: values.description.trim(),
  };
}

/** An edit's body: only what differs from `record`, the category the form opened with, so a
 * renamed category never moves back under an old parent. */
export function buildCategoryUpdate(
  values: CategoryFormValues,
  record: BookCategoryRecord,
): BookCategoryUpdateInput {
  return changedFields(
    buildCategoryInput(values),
    buildCategoryInput(recordToCategoryFormValues(record)),
  );
}
