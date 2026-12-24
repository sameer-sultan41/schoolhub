import type { ApiSchemas } from "@schoolhub/api-client";

import type { LeaveTypeRecord } from "@/services/modules/leave-requests/leave-requests-type";

/** The leave-type catalogue as HR configures it. The wire shape is the one the leave queue reads. */
export type { LeaveTypeRecord };

/** Who a type serves: students (attendance), staff (hr) or both. */
export type LeaveAppliesTo = ApiSchemas["AppliesToEnum"];

/** One cursor page of the catalogue, narrowed by search and audience. */
export interface LeaveTypePageQuery {
  cursor?: string;
  pageSize?: number;
  ordering?: string;
  search?: string;
  appliesTo?: LeaveAppliesTo;
}

/** A create or edit body, with the API's own field names. */
export interface LeaveTypeInput {
  name: string;
  code: string;
  applies_to: LeaveAppliesTo;
  is_paid: boolean;
  requires_attachment: boolean;
  max_consecutive_days: number | null;
  is_active: boolean;
}
