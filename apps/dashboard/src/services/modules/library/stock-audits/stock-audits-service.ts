import { fetchPage, type ApiSchemas } from "@schoolhub/api-client";
import { isOffsetPagination, type Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toLibraryQueryParams } from "@/services/shared/library";
import { STOCK_AUDIT_QUERY_FIELDS } from "./stock-audits-constant";
import { parseDifferenceCounts } from "./stock-audits-helper";
import type {
  StockAuditCloseInput,
  StockAuditCopyRecord,
  StockAuditDifferencePage,
  StockAuditDifferenceQuery,
  StockAuditInput,
  StockAuditQuery,
  StockAuditRecord,
  StockAuditScanRecord,
  StockAuditScanResult,
} from "./stock-audits-type";

/** The stock audit API calls (`/stock-audits`), reached through `Services.stockAudits.*`. */

const HTTP_STATUS_CREATED = 201;

export async function fetchAuditPage(query: StockAuditQuery): Promise<Page<StockAuditRecord>> {
  return fetchPage<StockAuditRecord>(apiClient, endpoints.library.stockAudits.list, {
    query: toLibraryQueryParams(query, STOCK_AUDIT_QUERY_FIELDS),
  });
}

export async function fetchAudit(id: string): Promise<StockAuditRecord> {
  const { data } = await apiClient.get<StockAuditRecord>(endpoints.library.stockAudits.detail(id));
  return data;
}

/** Starts an audit. A 409 when one of the same campus and category is already open. */
export async function startAudit(input: StockAuditInput): Promise<StockAuditRecord> {
  const { data } = await apiClient.post<StockAuditRecord>(
    endpoints.library.stockAudits.list,
    input,
  );
  return data;
}

/** One list of an audit's differences. Not `fetchPage`: that drops `meta.counts`. */
export async function fetchDifferences(
  id: string,
  { kind, page, pageSize }: StockAuditDifferenceQuery,
): Promise<StockAuditDifferencePage> {
  const { data, meta } = await apiClient.get<StockAuditCopyRecord[]>(
    endpoints.library.stockAudits.differences(id),
    { query: { kind, page, page_size: pageSize } },
  );
  const pagination = meta?.pagination;
  return {
    kind,
    items: data,
    ...(pagination && isOffsetPagination(pagination) ? { pagination } : {}),
    counts: parseDifferenceCounts(meta?.counts),
  };
}

/** Records a copy found on the shelf: 201 the first time, 200 for one already counted. */
export async function scanCopy(id: string, code: string): Promise<StockAuditScanResult> {
  const { data, status } = await apiClient.post<StockAuditScanRecord>(
    endpoints.library.stockAudits.scan(id),
    { code } satisfies ApiSchemas["ScanCopy"],
  );
  return { scan: data, isRepeat: status !== HTTP_STATUS_CREATED };
}

/** Ends an audit, marking the listed missing copies. All of it happens, or none. */
export async function closeAudit(
  id: string,
  input: StockAuditCloseInput,
): Promise<StockAuditRecord> {
  const { data } = await apiClient.post<StockAuditRecord>(
    endpoints.library.stockAudits.close(id),
    input,
  );
  return data;
}
