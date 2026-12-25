import { fetchLibraryExportUrl } from "@/services/shared/library-export";
import {
  createCopy,
  fetchCopyPage,
  findCopyByCode,
  triggerCopyLabels,
  updateCopy,
} from "./copies-service";

export const BookCopiesService = {
  fetchCopyPage,
  findCopyByCode,
  createCopy,
  updateCopy,
  triggerCopyLabels,
  fetchLabelsUrl: fetchLibraryExportUrl,
};
export type {
  BookCopyCondition,
  BookCopyInput,
  BookCopyQuery,
  BookCopyRecord,
  BookCopyStatus,
  BookCopyUpdateInput,
} from "./copies-type";
