import type { ApiSchemas } from "@schoolhub/api-client";
import type { LibraryListQuery } from "@/services/shared/library";

/** The generated wire shapes (ADR-0017). A loan past its due date reads `overdue`. */
export type BookIssueRecord = ApiSchemas["BookIssue"];
export type BookIssueStatus = ApiSchemas["BookIssueStatusEnum"];
export type ReturnCondition = ApiSchemas["ReturnConditionEnum"];

export type BookIssuesQuery = Omit<LibraryListQuery, "search"> & {
  studentId?: string;
  memberId?: string;
  bookCopyId?: string;
  status?: BookIssueStatus;
};

/** A due date other than the usual one, and why. The API refuses either without the other. */
export interface DueDateOverride {
  dueOn: string;
  reason: string;
}

export interface IssueCopyInput {
  memberId: string;
  override?: DueDateOverride;
}
