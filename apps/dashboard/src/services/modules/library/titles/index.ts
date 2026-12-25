import { fetchLibraryExportUrl } from "@/services/shared/library-export";
import {
  askTitles,
  createTitle,
  deleteTitle,
  fetchTitle,
  fetchTitlePage,
  mergeTitle,
  triggerTitleExport,
  triggerTitleImport,
  updateTitle,
} from "./titles-service";

export const BookTitlesService = {
  fetchTitlePage,
  fetchTitle,
  createTitle,
  updateTitle,
  deleteTitle,
  triggerTitleImport,
  triggerTitleExport,
  fetchExportUrl: fetchLibraryExportUrl,
  mergeTitle,
  askTitles,
};
export type {
  BookTitleAskFilters,
  BookTitleAskResult,
  BookTitleExportInput,
  BookTitleInput,
  BookTitleQuery,
  BookTitleRecord,
  BookTitleUpdateInput,
} from "./titles-type";
