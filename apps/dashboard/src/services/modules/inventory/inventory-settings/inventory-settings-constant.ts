/** The inventory settings' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const INVENTORY_SETTINGS_RESOURCE = "settings";
/** The one settings row of a school has no id: a stand-in for `queryKeys.detail`. */
export const INVENTORY_SETTINGS_ID = "current";
export const APPROVER_ROLES_RESOURCE = "approver-roles";

/** The API's own limits (`settings/serializers.py`, `settings/services.py`). */
export const NUMBER_PATTERN_MAX = 100;
export const APPROVAL_TIERS_MAX = 10;
export const TIER_ROLES_MAX = 20;

/** The default-category picker's "none" option: a `SelectItem` can't carry `""`. */
export const NO_EXPENSE_CATEGORY_OPTION = "none";

/** The form's top-level fields a server error may name; the tiers on screen add their own paths
 * (`settingsErrorFields`). */
export const INVENTORY_SETTINGS_ERROR_FIELDS = [
  "asset_tag_pattern",
  "po_no_pattern",
  "po_auto_approve_limit",
  "stock_requests_need_approval",
  "default_expense_category_id",
] as const;

/** A tier row's inputs a server error may name. */
export const APPROVAL_TIER_ERROR_KEYS = ["up_to", "role_ids"] as const;
