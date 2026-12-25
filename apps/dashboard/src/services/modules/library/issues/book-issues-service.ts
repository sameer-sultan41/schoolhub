import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toBookIssuesQueryParams } from "./book-issues-helper";
import type { BookIssueRecord, BookIssuesQuery } from "./book-issues-type";

/** One page of `/book-issues`, page-numbered. */
export async function fetchBookIssuePage(query: BookIssuesQuery): Promise<Page<BookIssueRecord>> {
  return fetchPage<BookIssueRecord>(apiClient, endpoints.library.issues.list, {
    query: toBookIssuesQueryParams(query),
  });
}
