import type { ApiSchemas } from "@schoolhub/api-client";

import type { StructurePageQuery } from "@/services/modules/school-organization/school-organization-type";

export type DesignationRecord = ApiSchemas["Designation"];

/** One page of `/designations`. */
export type DesignationPageQuery = Pick<
  StructurePageQuery,
  "page" | "pageSize" | "search" | "ordering" | "isActive"
>;

/** A create or edit body, with the API's own field names. */
export type DesignationInput = Required<
  Pick<DesignationRecord, "name" | "code" | "description" | "level" | "is_active">
>;
