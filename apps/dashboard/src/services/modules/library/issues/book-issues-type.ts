import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017). A loan past its due date reads `overdue`. */
export type BookIssueRecord = ApiSchemas["BookIssue"];
export type BookIssueStatus = ApiSchemas["BookIssueStatusEnum"];

export interface BookIssuesQuery {
  studentId?: string;
  status?: BookIssueStatus;
  ordering?: string;
  page?: number;
  pageSize?: number;
}
