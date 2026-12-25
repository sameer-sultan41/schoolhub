import type { ApiSchemas } from "@schoolhub/api-client";
import type { LibraryListQuery } from "@/services/shared/library";

/** A library membership as the API returns it: one student's or one staff member's. */
export type LibraryMemberRecord = ApiSchemas["LibraryMember"];
export type LibraryMemberType = ApiSchemas["PersonTypeEnum"];
export type LibraryMemberStatus = ApiSchemas["LibraryMemberStatusEnum"];

export type LibraryMemberQuery = LibraryListQuery & {
  memberType?: LibraryMemberType;
  status?: LibraryMemberStatus;
  /** A scanned member number, matched whole. */
  memberNo?: string;
};

type ReadOnlyMemberField =
  "id" | "member_name" | "member_no" | "joined_on" | "created_at" | "updated_at";

/** A limit left out is copied from the school's library settings. */
export type LibraryMemberInput = Omit<LibraryMemberRecord, ReadOnlyMemberField | "status">;
/** Who a membership belongs to never changes. */
export type LibraryMemberUpdateInput = Partial<
  Pick<LibraryMemberRecord, "max_books" | "max_loan_days" | "status">
>;
