import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toCampaignQueryParams } from "./campaigns-helper";
import type {
  AdmissionCampaignInput,
  AdmissionCampaignQuery,
  AdmissionCampaignRecord,
  AdmissionCampaignUpdateInput,
  CloneCampaignInput,
} from "./campaigns-type";

/** The admission campaigns API calls (`/admission-campaigns`), reached through
 * `Services.admissionCampaigns.*`. */

const paths = endpoints.admissions.campaigns;

export async function fetchCampaignPage(
  query: AdmissionCampaignQuery = {},
): Promise<Page<AdmissionCampaignRecord>> {
  return fetchPage<AdmissionCampaignRecord>(apiClient, paths.list, {
    query: toCampaignQueryParams(query),
  });
}

export async function fetchCampaign(id: string): Promise<AdmissionCampaignRecord> {
  const { data } = await apiClient.get<AdmissionCampaignRecord>(paths.detail(id));
  return data;
}

/** A new campaign is always a draft, off the website. */
export async function createCampaign(
  input: AdmissionCampaignInput,
): Promise<AdmissionCampaignRecord> {
  const { data } = await apiClient.post<AdmissionCampaignRecord>(paths.list, input);
  return data;
}

export async function updateCampaign(
  id: string,
  input: AdmissionCampaignUpdateInput,
): Promise<AdmissionCampaignRecord> {
  const { data } = await apiClient.patch<AdmissionCampaignRecord>(paths.detail(id), input);
  return data;
}

/** On the website, and open if it was a draft. */
export async function publishCampaign(id: string): Promise<AdmissionCampaignRecord> {
  const { data } = await apiClient.post<AdmissionCampaignRecord>(paths.publish(id));
  return data;
}

/** Stops applications and takes it off the website. */
export async function closeCampaign(id: string): Promise<AdmissionCampaignRecord> {
  const { data } = await apiClient.post<AdmissionCampaignRecord>(paths.close(id));
  return data;
}

/** A draft copy in another session, its dates shifted into that session. */
export async function cloneCampaign(
  id: string,
  input: CloneCampaignInput,
): Promise<AdmissionCampaignRecord> {
  const { data } = await apiClient.post<AdmissionCampaignRecord>(paths.clone(id), input);
  return data;
}
