import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { readDuplicateOf, type CreatedWithDuplicate } from "@/services/shared/admissions";
import type { LeadRecord } from "@/services/modules/admissions/leads/leads-type";
import { toEnquiryQueryParams } from "./enquiries-helper";
import type {
  ConvertEnquiryInput,
  EnquiryInput,
  EnquiryQuery,
  EnquiryRecord,
  EnquiryUpdateInput,
  MergeEnquiryInput,
} from "./enquiries-type";

/** The enquiries API calls (`/enquiries`), reached through `Services.enquiries.*`. */

const paths = endpoints.admissions.enquiries;

export async function fetchEnquiryPage(query: EnquiryQuery = {}): Promise<Page<EnquiryRecord>> {
  return fetchPage<EnquiryRecord>(apiClient, paths.list, { query: toEnquiryQueryParams(query) });
}

export async function fetchEnquiry(id: string): Promise<EnquiryRecord> {
  const { data } = await apiClient.get<EnquiryRecord>(paths.detail(id));
  return data;
}

/** The new record, and the open duplicate `meta.duplicate_of` names (if any). */
export async function createEnquiry(
  input: EnquiryInput,
): Promise<CreatedWithDuplicate<EnquiryRecord>> {
  const { data, meta } = await apiClient.post<EnquiryRecord>(paths.list, input);
  return { record: data, duplicateOf: readDuplicateOf(meta) };
}

export async function updateEnquiry(id: string, input: EnquiryUpdateInput): Promise<EnquiryRecord> {
  const { data } = await apiClient.patch<EnquiryRecord>(paths.detail(id), input);
  return data;
}

/** The new lead; a second conversion is a 409. */
export async function convertEnquiryToLead(
  id: string,
  input: ConvertEnquiryInput = {},
): Promise<LeadRecord> {
  const { data } = await apiClient.post<LeadRecord>(paths.convertToLead(id), input);
  return data;
}

/** Folds `drop_id` into this enquiry; the kept enquiry comes back. */
export async function mergeEnquiry(id: string, input: MergeEnquiryInput): Promise<EnquiryRecord> {
  const { data } = await apiClient.post<EnquiryRecord>(paths.merge(id), input);
  return data;
}
