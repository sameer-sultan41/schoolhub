import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toStructureQueryParams } from "@/services/modules/school-organization/school-organization-helper";
import type {
  DesignationInput,
  DesignationPageQuery,
  DesignationRecord,
} from "./designations-type";

/** The school's designations (`/designations`), reached through `Services.designations.*`.
 * Writes need `staff.designation.*`. */

export async function fetchDesignationPage(
  query: DesignationPageQuery,
): Promise<Page<DesignationRecord>> {
  return fetchPage<DesignationRecord>(apiClient, endpoints.designations.list, {
    query: toStructureQueryParams(query),
  });
}

export async function createDesignation(input: DesignationInput): Promise<DesignationRecord> {
  const { data } = await apiClient.post<DesignationRecord>(endpoints.designations.list, input);
  return data;
}

/** Deactivating one leaves the people who hold it as they are. */
export async function updateDesignation(
  id: string,
  input: Partial<DesignationInput>,
): Promise<DesignationRecord> {
  const { data } = await apiClient.patch<DesignationRecord>(
    endpoints.designations.detail(id),
    input,
  );
  return data;
}

/** Refused (422) while any staff record holds it. */
export async function deleteDesignation(id: string): Promise<void> {
  await apiClient.delete(endpoints.designations.detail(id));
}
