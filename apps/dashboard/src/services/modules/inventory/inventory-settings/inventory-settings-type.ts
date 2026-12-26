import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017). Amounts are decimal strings. */
export type InventorySettings = ApiSchemas["InventorySettings"];
/** The settings a save changes: a key left out is not touched. */
export type InventorySettingsInput = ApiSchemas["PatchedInventorySettingsUpdate"];
export type ApprovalTier = ApiSchemas["ApprovalTier"];
export type ApproverRole = ApiSchemas["ApproverRole"];
