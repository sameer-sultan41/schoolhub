import type { QueryParams } from "@schoolhub/api-client";

import { toInventoryQueryParams } from "@/services/shared/inventory";
import type { ReturnFormValues } from "./asset-assignments.schema";
import type { AssetAssignmentQuery, AssetReturnInput } from "./asset-assignments-type";

/** The custody records' pure helpers: plain data in, plain data out. */

export function toAssetAssignmentQueryParams(query: AssetAssignmentQuery): QueryParams {
  return toInventoryQueryParams(query, { asset_id: query.assetId, status: query.status });
}

/** Form values -> the return body; the schema has already refused an unset condition. */
export function buildReturnInput(values: ReturnFormValues): AssetReturnInput {
  if (values.condition === "") throw new Error("a return needs a condition");
  return { returned_on: values.returned_on, condition: values.condition };
}
