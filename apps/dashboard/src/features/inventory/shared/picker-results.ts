import { isOffsetPagination, type Page } from "@schoolhub/types";

import { PICKER_RESULTS_PAGE_SIZE } from "@/services/modules/message-threads/message-threads-constant";

/** The rows a search picker lists from the page it read, and whether some may be missing: past the
 * short list, or on pages that were not read. */
export function pickerResults<T>(page: Page<T> | undefined, isOffered: (item: T) => boolean) {
  const offered = (page?.items ?? []).filter(isOffered);
  const pagination = page?.pagination;
  const hasMorePages =
    pagination !== undefined && isOffsetPagination(pagination) && pagination.total_pages > 1;
  return {
    results: offered.slice(0, PICKER_RESULTS_PAGE_SIZE),
    hasMore: hasMorePages || offered.length > PICKER_RESULTS_PAGE_SIZE,
  };
}
