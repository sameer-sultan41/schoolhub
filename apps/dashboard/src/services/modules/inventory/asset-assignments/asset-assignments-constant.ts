import type { AssetReturnCondition } from "./asset-assignments-type";

/** The custody records' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const ASSET_ASSIGNMENTS_RESOURCE = "asset-assignments";

/** Keyed so the compiler checks the set against the generated enum. */
const RETURN_CONDITION_SET: Record<AssetReturnCondition, true> = {
  good: true,
  fair: true,
  poor: true,
  broken: true,
};
export const RETURN_CONDITIONS = Object.keys(RETURN_CONDITION_SET) as AssetReturnCondition[];

/** The fields a refused return may name; any other is the form's own message. */
export const RETURN_ERROR_FIELDS = ["returned_on", "condition"] as const;
