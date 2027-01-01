import type { ApiSchemas } from "@schoolhub/api-client";

import type { CorrectionStatus } from "@/services/modules/attendance-corrections/attendance-corrections-type";
import type { BulkMarkInput } from "@/services/modules/student-attendance/student-attendance-type";

/** The generated wire shapes (ADR-0017). */
export type LateRegisterRecord = ApiSchemas["LateRegister"];
export type LateRegisterDetail = ApiSchemas["LateRegisterDetail"];

/** `:bulk-mark`'s input, and why the register is late. */
export interface SendLateRegisterInput extends BulkMarkInput {
  reason: string;
}

/** One cursor page of late registers. `mine`: `true` is the caller's own, left out is every one
 * they may read. */
export interface LateRegisterPageQuery {
  cursor?: string;
  pageSize?: number;
  ordering?: string;
  status?: CorrectionStatus;
  mine?: true;
}
