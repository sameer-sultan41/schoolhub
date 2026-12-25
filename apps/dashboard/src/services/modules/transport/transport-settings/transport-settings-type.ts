import type { ApiSchemas } from "@schoolhub/api-client";

/** `GET /transport-settings`: the effective values, defaults applied. */
export type TransportSettings = ApiSchemas["TransportSettings"];

/** What a month costs a student who rides for only part of it. */
export type TransportPartMonth = ApiSchemas["PartMonthEnum"];

/** Any subset of the settings; a null `fee_head_id` stops billing. */
export type TransportSettingsUpdate = ApiSchemas["PatchedTransportSettingsUpdate"];

/** An expense category a maintenance cost can be filed under. */
export type TransportExpenseCategory = ApiSchemas["TransportExpenseCategory"];

/** None offered: finance is off, or it is on with no active category. */
export interface TransportExpenseCategories {
  financeEnabled: boolean;
  categories: TransportExpenseCategory[];
}

/** A fee head transport can be billed under. */
export type TransportFeeHead = ApiSchemas["TransportFeeHead"];
