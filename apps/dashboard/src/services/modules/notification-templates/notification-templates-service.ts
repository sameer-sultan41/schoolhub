import { cursorOf, fetchPage } from "@schoolhub/api-client";
import { apiClient } from "@/lib/auth";
import { withoutUndefined } from "@/lib/helpers";
import { endpoints } from "@/services/endpoints";
import {
  TEMPLATE_OVERRIDES_MAX_PAGES,
  TEMPLATE_OVERRIDES_PAGE_SIZE,
} from "./notification-templates-constant";
import type {
  PlatformTemplate,
  TemplateOverrideInput,
  TemplateOverrideRecord,
  TemplateOverrideUpdate,
  TemplatePreview,
} from "./notification-templates-type";

/** The notification template calls (`/notification-templates`), reached through
 * `Services.notificationTemplates.*`. */

/** Every override the tenant has, active or not, following the cursor to the end. */
export async function listTemplateOverrides(): Promise<TemplateOverrideRecord[]> {
  const items: TemplateOverrideRecord[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < TEMPLATE_OVERRIDES_MAX_PAGES; page += 1) {
    const result = await fetchPage<TemplateOverrideRecord>(
      apiClient,
      endpoints.notificationTemplates.list,
      {
        query: { page_size: TEMPLATE_OVERRIDES_PAGE_SIZE, ...(cursor ? { cursor } : {}) },
      },
    );
    items.push(...result.items);
    cursor = cursorOf(result.pagination);
    if (!cursor) return items;
  }
  throw new Error(
    `More than ${TEMPLATE_OVERRIDES_MAX_PAGES} pages of template overrides; the catalog would be partial.`,
  );
}

/** The platform defaults an override replaces (G1); one unpaginated list. */
export async function listPlatformTemplates(): Promise<PlatformTemplate[]> {
  const { data } = await apiClient.get<PlatformTemplate[]>(
    endpoints.notificationTemplates.defaults,
  );
  return data;
}

export async function createTemplateOverride(
  input: TemplateOverrideInput,
): Promise<TemplateOverrideRecord> {
  const { data } = await apiClient.post<TemplateOverrideRecord>(
    endpoints.notificationTemplates.list,
    input,
  );
  return data;
}

export async function updateTemplateOverride(
  id: string,
  input: TemplateOverrideUpdate,
): Promise<TemplateOverrideRecord> {
  const { data } = await apiClient.patch<TemplateOverrideRecord>(
    endpoints.notificationTemplates.detail(id),
    withoutUndefined(input),
  );
  return data;
}

/** Removes the override; the platform default applies again. */
export async function deleteTemplateOverride(id: string): Promise<void> {
  await apiClient.delete(endpoints.notificationTemplates.detail(id));
}

/** Renders the saved override with `[variable]` sample values; nothing is sent or saved. */
export async function previewTemplateOverride(id: string): Promise<TemplatePreview> {
  const { data } = await apiClient.post<TemplatePreview>(
    endpoints.notificationTemplates.preview(id),
  );
  return data;
}
