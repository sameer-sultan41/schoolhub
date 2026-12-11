import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { readDuplicateOf, type CreatedWithDuplicate } from "@/services/shared/admissions";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { toLeadQueryParams } from "./leads-helper";
import type {
  ConvertedApplication,
  ConvertLeadInput,
  LeadInput,
  LeadQuery,
  LeadRecord,
  LeadUpdateInput,
} from "./leads-type";

/** The leads API calls (`/leads`), reached through `Services.leads.*`. */

const paths = endpoints.admissions.leads;

/** Sorted by next follow-up by default (D4). */
export async function fetchLeadPage(query: LeadQuery = {}): Promise<Page<LeadRecord>> {
  return fetchPage<LeadRecord>(apiClient, paths.list, { query: toLeadQueryParams(query) });
}

export async function fetchLead(id: string): Promise<LeadRecord> {
  const { data } = await apiClient.get<LeadRecord>(paths.detail(id));
  return data;
}

/** The new record, and the open duplicate `meta.duplicate_of` names (if any). */
export async function createLead(input: LeadInput): Promise<CreatedWithDuplicate<LeadRecord>> {
  const { data, meta } = await apiClient.post<LeadRecord>(paths.list, input);
  return { record: data, duplicateOf: readDuplicateOf(meta) };
}

export async function updateLead(id: string, input: LeadUpdateInput): Promise<LeadRecord> {
  const { data } = await apiClient.patch<LeadRecord>(paths.detail(id), input);
  return data;
}

/** A draft application from the lead, which moves to `application_started`. */
export async function convertLead(
  id: string,
  input: ConvertLeadInput,
): Promise<ConvertedApplication> {
  const { data } = await apiClient.post<ConvertedApplication>(paths.convert(id), input);
  return data;
}

/** `POST /leads:import` (multipart, `.csv` or `.xlsx`) -> `202` + job, polled through
 * `Services.jobs`. */
export async function triggerLeadImport(file: File): Promise<{ jobId: string }> {
  const body = new FormData();
  body.append("file", file);
  const { data } = await apiClient.post<JobAccepted>(paths.import, body);
  return { jobId: data.job_id };
}
