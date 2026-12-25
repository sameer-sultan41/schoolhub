import type { ApiSchemas } from "@schoolhub/api-client";

import type { InventoryListQuery } from "@/services/shared/inventory";

/** The generated wire shape (ADR-0017): an asset the signed-in staff member holds. */
export type MyAssetRecord = ApiSchemas["MyAsset"];

/** `GET /my-assets` parameters. */
export type MyAssetQuery = InventoryListQuery;
