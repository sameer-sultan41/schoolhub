/** What the reporting lists share: their query-key module and the parameters each one takes. */

/** Apart from the catalog's module, so saving a report does not run the one on screen again. */
export const SAVED_REPORTING_QUERY_MODULE = "reporting-saved";

/** A type, not an interface, so a page query can be a query key's params. */
export type ReportingListQuery = {
  page?: number;
  pageSize?: number;
  search?: string;
  ordering?: string;
};

export function toReportingListParams({ page, pageSize, search, ordering }: ReportingListQuery) {
  return { page, page_size: pageSize, search, ordering };
}

/** Whether an edit changes nothing, so there is nothing to send. */
export function isEmptyUpdate(update: object): boolean {
  return Object.keys(update).length === 0;
}
