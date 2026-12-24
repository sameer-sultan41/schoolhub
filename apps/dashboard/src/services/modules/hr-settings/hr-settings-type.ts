import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shape (ADR-0017): the effective HR settings, defaults applied. */
export type HrSettingsRecord = ApiSchemas["HrSettings"];
export type HrLeaveYear = HrSettingsRecord["leave_year"];
