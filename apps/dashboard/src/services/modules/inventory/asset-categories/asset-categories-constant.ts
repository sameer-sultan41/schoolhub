/** The asset categories' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const ASSET_CATEGORIES_RESOURCE = "asset-categories";

/** `AssetCategory.name`'s column length. */
export const ASSET_CATEGORY_NAME_MAX = 100;

/** The parent picker's "top level" option: a `SelectItem` can't carry `""`. */
export const NO_PARENT_OPTION = "none";

/** Joins a category's ancestors in the parent picker ("Furniture / Chairs"). */
export const CATEGORY_PATH_SEPARATOR = " / ";

/** The form fields a server error may name; any other is the form's own message. */
export const ASSET_CATEGORY_ERROR_FIELDS = ["name", "parent_id", "depreciation_rate"] as const;
