import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { StaffHistoryEvent } from "./staff-history-type";

/** A staff member's history timeline (`GET /staff/{id}/history`), reached through
 * `Services.staffHistory.*`. */

/** Every event, oldest first; a 404 when the staff member is out of the caller's reach. */
export async function fetchStaffHistory(staffId: string): Promise<StaffHistoryEvent[]> {
  const { data } = await apiClient.get<StaffHistoryEvent[]>(endpoints.staffHistory(staffId));
  return data;
}
