import { isUuid } from "@/lib/helpers";
import type { BookCategoryQuery } from "./categories-type";

/** The book categories' constants. Reads live under `LIBRARY_QUERY_MODULE`. */
export const CATEGORIES_RESOURCE = "categories";
/** Every category at once, for the pickers and the names a row shows. */
export const CATEGORY_OPTIONS_RESOURCE = "category-options";

/** `BookCategory.name`'s column length. */
export const CATEGORY_NAME_MAX = 100;

/** Between the levels of a category's path: "Fiction › Urdu novels". */
export const CATEGORY_PATH_SEPARATOR = " › ";

export const CATEGORY_QUERY_FIELDS: ReadonlyArray<readonly [keyof BookCategoryQuery, string]> = [
  ["parentId", "parent_id"],
];

/** Column id -> `BookCategoryViewSet.ordering_fields`. */
export const CATEGORIES_SORT_FIELD: Readonly<Record<string, string>> = { name: "name" };
export const CATEGORIES_SORTABLE_IDS = Object.keys(CATEGORIES_SORT_FIELD);
export const CATEGORIES_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "name", desc: false },
];

/** The table's row-actions column id: hidden for a viewer with no category action. */
export const CATEGORIES_ACTIONS_COLUMN_ID = "actions";

/** The list's URL filters (`useDataGridUrlState`). */
export const CATEGORIES_URL_FILTERS = {
  parent: { default: "", isValid: isUuid },
};

/** The form's fields a server error may name; any other is the form's message. */
export const CATEGORY_ERROR_FIELDS = ["name", "parent_id", "description"] as const;
