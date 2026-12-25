import { collectNumberedPages, fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toTemplateQueryParams } from "./certificates-helper";
import type {
  CertificateApproverRole,
  CertificateDraft,
  CertificateDraftRequest,
  CertificateDraftResult,
  CertificateMergeField,
  CertificateSettings,
  CertificateSettingsUpdate,
  CertificateTemplate,
  CertificateTemplateContent,
  CertificateTemplateInput,
  CertificateTemplatePageQuery,
  CertificateTemplateRow,
  CertificateTemplateStarter,
} from "./certificates-type";

/** The certificates module's API calls, reached through `Services.certificates.*`. */

const paths = endpoints.certificateTemplates;

/** One page of templates, every version its own row. */
export async function fetchTemplatePage(
  query: CertificateTemplatePageQuery,
): Promise<Page<CertificateTemplateRow>> {
  return fetchPage<CertificateTemplateRow>(apiClient, paths.list, {
    query: toTemplateQueryParams(query),
  });
}

export async function fetchTemplate(id: string): Promise<CertificateTemplate> {
  const { data } = await apiClient.get<CertificateTemplate>(paths.detail(id));
  return data;
}

/**
 * The version of this code and language now in use, or `null`. The language is matched here
 * because the API ignores a blank `locale` filter, and blank is the school's own language.
 */
export async function fetchActiveVersion({
  code,
  locale = "",
}: Pick<CertificateTemplateRow, "code" | "locale">): Promise<CertificateTemplateRow | null> {
  const rows = await collectNumberedPages<CertificateTemplateRow>(apiClient, paths.list, {
    query: toTemplateQueryParams({ code, status: "active", pageSize: MAX_PAGE_SIZE }),
  });
  return rows.find((row) => (row.locale ?? "") === locale) ?? null;
}

/** Every active template, by name: what a document can be prepared from. */
export async function fetchActiveTemplates(): Promise<CertificateTemplateRow[]> {
  return collectNumberedPages<CertificateTemplateRow>(apiClient, paths.list, {
    query: toTemplateQueryParams({ status: "active", ordering: "name", pageSize: MAX_PAGE_SIZE }),
  });
}

/** A new template is a draft at version 1. */
export async function createTemplate(
  input: CertificateTemplateInput,
): Promise<CertificateTemplate> {
  const { data } = await apiClient.post<CertificateTemplate>(paths.list, input);
  return data;
}

/** Only a draft may change. */
export async function updateTemplate(
  id: string,
  input: CertificateTemplateContent,
): Promise<CertificateTemplate> {
  const { data } = await apiClient.patch<CertificateTemplate>(paths.detail(id), input);
  return data;
}

/** Puts a draft in use; the active version of the same code and language is superseded. */
export async function activateTemplate(id: string): Promise<CertificateTemplate> {
  const { data } = await apiClient.post<CertificateTemplate>(paths.action(id, "activate"));
  return data;
}

/** A new draft copied from this version; a 422 when the template already has a draft. */
export async function startNewVersion(id: string): Promise<CertificateTemplate> {
  const { data } = await apiClient.post<CertificateTemplate>(paths.action(id, "new-version"));
  return data;
}

/** Takes the version out of use; it stays in the list and on the documents it made. */
export async function deactivateTemplate(id: string): Promise<void> {
  await apiClient.delete(paths.detail(id));
}

/** The saved template with sample details, as the PDF the server prints. */
export async function previewTemplate(id: string): Promise<Blob> {
  return apiClient.downloadBlob(paths.action(id, "preview"), { method: "POST" });
}

export async function fetchStarters(): Promise<CertificateTemplateStarter[]> {
  const { data } = await apiClient.get<CertificateTemplateStarter[]>(paths.starters);
  return data;
}

/** Every record field a template may print, for all subjects. */
export async function fetchMergeFields(): Promise<CertificateMergeField[]> {
  const { data } = await apiClient.get<CertificateMergeField[]>(paths.mergeFields);
  return data;
}

/** Every role a chain's role step may name, across every page (a school has few). */
export async function fetchApproverRoles(): Promise<CertificateApproverRole[]> {
  return collectNumberedPages<CertificateApproverRole>(apiClient, paths.approverRoles, {
    query: { page_size: MAX_PAGE_SIZE },
  });
}

/** Wording drafted by the AI provider for the editor to show. Nothing is saved. */
export async function draftTemplateWithAi(
  input: CertificateDraftRequest,
): Promise<CertificateDraftResult> {
  const { data, meta } = await apiClient.post<CertificateDraft>(paths.draftWithAi, input);
  return { draft: data, budgetWarning: meta?.budget_warning === true };
}

export async function fetchCertificateSettings(): Promise<CertificateSettings> {
  const { data } = await apiClient.get<CertificateSettings>(endpoints.certificateSettings);
  return data;
}

/** Saves the settings given and returns them all; a setting left out keeps its value. */
export async function updateCertificateSettings(
  input: CertificateSettingsUpdate,
): Promise<CertificateSettings> {
  const { data } = await apiClient.patch<CertificateSettings>(endpoints.certificateSettings, input);
  return data;
}
