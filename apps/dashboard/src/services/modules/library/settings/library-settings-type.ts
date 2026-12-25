import type { ApiSchemas } from "@schoolhub/api-client";

/** The library policy as the API returns it, with the fee heads a fine may post to. */
export type LibrarySettingsRecord = ApiSchemas["LibrarySettings"];
export type FineFeeHeadOption = ApiSchemas["FineFeeHeadOption"];

/** The settings a save changes: a key left out is not touched. */
export type LibrarySettingsInput = ApiSchemas["PatchedLibrarySettingsUpdate"];
