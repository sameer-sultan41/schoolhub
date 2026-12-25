import { createCopy, fetchCopyPage, findCopyByCode, updateCopy } from "./copies-service";

export const BookCopiesService = {
  fetchCopyPage,
  findCopyByCode,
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
