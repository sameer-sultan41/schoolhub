import type { ApiSchemas } from "@schoolhub/api-client";
import type { LibraryListQuery } from "@/services/shared/library";

/** A fine as either reader gets it (ADR-0017): a family sees fewer fields than staff do. */
export type LibraryFineRecord = ApiSchemas["LibraryFineRead"];
/** A fine as staff read it, with who set the amount and where its loan stands. */
export type StaffLibraryFineRecord = ApiSchemas["LibraryFine"];
export type LibraryFineStatus = ApiSchemas["LibraryFineStatusEnum"];
export type LibraryFineType = ApiSchemas["LibraryFineTypeEnum"];

export type LibraryFinesQuery = Omit<LibraryListQuery, "search"> & {
  studentId?: string;
  memberId?: string;
  fineType?: LibraryFineType;
  status?: LibraryFineStatus;
};

export type AssessFineInput = ApiSchemas["AssessFine"];
