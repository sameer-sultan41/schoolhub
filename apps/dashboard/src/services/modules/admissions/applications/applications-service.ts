import { collectNumberedPages, fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import {
  BOOKABLE_APPLICATIONS_MAX_PAGES,
  INTERVIEW_BOOKABLE_STATUS,
} from "./applications-constant";
import { readDuplicateIds, toApplicationQueryParams } from "./applications-helper";
import type {
  ApplicationDetailRecord,
  ApplicationInput,
  ApplicationQuery,
  ApplicationRecord,
  ApplicationUpdateInput,
  IssuedToken,
  ReviewApplicationInput,
  SubmitApplicationInput,
  SubmittedApplication,
  WithdrawApplicationInput,
} from "./applications-type";

/** The applications API calls (`/applications`), reached through `Services.applications.*`. */

const paths = endpoints.admissions.applications;

export async function fetchApplicationPage(
  query: ApplicationQuery = {},
): Promise<Page<ApplicationRecord>> {
  return fetchPage<ApplicationRecord>(apiClient, paths.list, {
    query: toApplicationQueryParams(query),
  });
}

/** Every application an interview can be booked for, from every page, for a picker. */
export async function fetchBookableApplications(): Promise<ApplicationRecord[]> {
  return collectNumberedPages<ApplicationRecord>(apiClient, paths.list, {
    query: toApplicationQueryParams({ status: INTERVIEW_BOOKABLE_STATUS, pageSize: MAX_PAGE_SIZE }),
    maxPages: BOOKABLE_APPLICATIONS_MAX_PAGES,
  });
}

export async function fetchApplication(id: string): Promise<ApplicationDetailRecord> {
  const { data } = await apiClient.get<ApplicationDetailRecord>(paths.detail(id));
  return data;
}

/** A staff entry is always a draft, submitted via the dashboard. */
export async function createApplication(input: ApplicationInput): Promise<ApplicationRecord> {
  const { data } = await apiClient.post<ApplicationRecord>(paths.list, input);
  return data;
}

export async function updateApplication(
  id: string,
  input: ApplicationUpdateInput,
): Promise<ApplicationRecord> {
  const { data } = await apiClient.patch<ApplicationRecord>(paths.detail(id), input);
  return data;
}

/** `draft -> submitted`, with any duplicates the server flags. A late override sends its
 * reason. */
export async function submitApplication(
  id: string,
  input: SubmitApplicationInput = {},
): Promise<SubmittedApplication> {
  const { data, meta } = await apiClient.post<ApplicationRecord>(paths.submit(id), input);
  return { application: data, duplicateIds: readDuplicateIds(meta) };
}

export async function reviewApplication(
  id: string,
  input: ReviewApplicationInput,
): Promise<ApplicationRecord> {
  const { data } = await apiClient.post<ApplicationRecord>(paths.review(id), input);
  return data;
}

export async function withdrawApplication(
  id: string,
  input: WithdrawApplicationInput,
): Promise<ApplicationRecord> {
  const { data } = await apiClient.post<ApplicationRecord>(paths.withdraw(id), input);
  return data;
}

/** A fresh tracking token, returned once (D5): the previous one stops working. */
export async function reissueApplicationToken(id: string): Promise<IssuedToken> {
  const { data } = await apiClient.post<IssuedToken>(paths.reissueToken(id));
  return data;
}
