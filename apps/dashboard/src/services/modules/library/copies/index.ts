import { createCopy, fetchCopyPage, updateCopy } from "./copies-service";

export const BookCopiesService = {
  fetchCopyPage,
  createCopy,
  updateCopy,
};
export type {
  BookCopyCondition,
  BookCopyInput,
  BookCopyQuery,
  BookCopyRecord,
  BookCopyStatus,
  BookCopyUpdateInput,
} from "./copies-type";
