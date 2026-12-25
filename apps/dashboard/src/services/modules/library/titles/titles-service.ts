import { fetchPage, type ApiSchemas } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { toLibraryQueryParams } from "@/services/shared/library";
import { TITLE_QUERY_FIELDS } from "./titles-constant";
import type {
  BookTitleAskResult,
  BookTitleExportInput,
  BookTitleInput,
  BookTitleQuery,
  BookTitleRecord,
  BookTitleUpdateInput,
} from "./titles-type";

/** The catalogue title API calls (`/book-titles`), reached through `Services.bookTitles.*`. */

export async function fetchTitlePage(query: BookTitleQuery): Promise<Page<BookTitleRecord>> {
  return fetchPage<BookTitleRecord>(apiClient, endpoints.library.titles.list, {
    query: toLibraryQueryParams(query, TITLE_QUERY_FIELDS),
  });
}

export async function fetchTitle(id: string): Promise<BookTitleRecord> {
  const { data } = await apiClient.get<BookTitleRecord>(endpoints.library.titles.detail(id));
  return data;
}

export async function createTitle(input: BookTitleInput): Promise<BookTitleRecord> {
  const { data } = await apiClient.post<BookTitleRecord>(endpoints.library.titles.list, input);
  return data;
}

export async function updateTitle(
  id: string,
  input: BookTitleUpdateInput,
): Promise<BookTitleRecord> {
  const { data } = await apiClient.patch<BookTitleRecord>(
    endpoints.library.titles.detail(id),
    input,
  );
  return data;
}

/** Deletes a title. One with any copy, a withdrawn one included, is a 409. */
export async function deleteTitle(id: string): Promise<void> {
  await apiClient.delete(endpoints.library.titles.detail(id));
}

/** Queues a catalogue import; each row is saved on its own, so some can fail and others stay. */
export async function triggerTitleImport(file: File): Promise<{ jobId: string }> {
  const body = new FormData();
  body.append("file", file);
  const { data } = await apiClient.post<JobAccepted>(endpoints.library.titles.import, body);
  return { jobId: data.job_id };
}

/** Queues a file of the titles the filters match, one row per copy. */
export async function triggerTitleExport({
  format,
  ...filters
}: BookTitleExportInput): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(endpoints.library.titles.export, {
    ...toLibraryQueryParams<BookTitleQuery>(filters, TITLE_QUERY_FIELDS),
    format,
  });
  return { jobId: data.job_id };
}

/** Moves every copy of `sourceId` to `keptId` and deletes `sourceId`; answers the kept title. */
export async function mergeTitle(keptId: string, sourceId: string): Promise<BookTitleRecord> {
  const { data } = await apiClient.post<BookTitleRecord>(endpoints.library.titles.merge(keptId), {
    source_id: sourceId,
  } satisfies ApiSchemas["MergeTitle"]);
  return data;
}

/** Asks the AI search a question; a 403 `module_disabled` when the school has it off. */
export async function askTitles(question: string): Promise<BookTitleAskResult> {
  const { data, meta } = await apiClient.post<ApiSchemas["BookTitleAnswer"]>(
    endpoints.library.titles.ask,
    { question } satisfies ApiSchemas["BookTitleAsk"],
  );
  return {
    filters: data.interpreted_filters,
    results: data.results,
    totalCount: Number(meta?.total_count ?? data.results.length),
    usedFallback: data.used_fallback,
    budgetWarning: meta?.budget_warning === true,
  };
}
