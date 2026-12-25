import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017): staff read more fields than a family does. */
export type LibraryFineRecord = ApiSchemas["LibraryFineRead"];
export type LibraryFineStatus = ApiSchemas["LibraryFineStatusEnum"];
export type LibraryFineType = ApiSchemas["LibraryFineTypeEnum"];

export interface LibraryFinesQuery {
  studentId?: string;
  status?: LibraryFineStatus;
  ordering?: string;
  page?: number;
  pageSize?: number;
}
