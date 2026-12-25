/** The type re-exports of the library domains, behind `@/services` (through `./types`). */

export type { LibraryListQuery } from "./shared/library";
export type {
  BookCategoryInput,
  BookCategoryQuery,
  BookCategoryRecord,
} from "./modules/library/categories";
export type {
  BookTitleInput,
  BookTitleQuery,
  BookTitleRecord,
  BookTitleUpdateInput,
} from "./modules/library/titles";
export type {
  BookCopyCondition,
  BookCopyInput,
  BookCopyQuery,
  BookCopyRecord,
  BookCopyStatus,
  BookCopyUpdateInput,
} from "./modules/library/copies";
export type {
  FineFeeHeadOption,
  LibrarySettingsInput,
  LibrarySettingsRecord,
} from "./modules/library/settings";
export type {
  LibraryMemberInput,
  LibraryMemberQuery,
  LibraryMemberRecord,
  LibraryMemberStatus,
  LibraryMemberType,
  LibraryMemberUpdateInput,
} from "./modules/library/members";
export type {
  BookIssueRecord,
  BookIssuesQuery,
  BookIssueStatus,
  DueDateOverride,
  IssueCopyInput,
  ReturnCondition,
} from "./modules/library/issues";
export type {
  AssessFineInput,
  LibraryFineRecord,
  LibraryFinesQuery,
  LibraryFineStatus,
  LibraryFineType,
  StaffLibraryFineRecord,
} from "./modules/library/fines";
export type {
  LibraryCatalogueQuery,
  LibraryCatalogueRecord,
} from "./modules/library/portal-catalogue";
