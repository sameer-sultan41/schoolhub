import {
  createTitle,
  deleteTitle,
  fetchTitle,
  fetchTitlePage,
  updateTitle,
} from "./titles-service";

export const BookTitlesService = {
  fetchTitlePage,
  fetchTitle,
  createTitle,
  updateTitle,
  deleteTitle,
};
export type {
  BookTitleInput,
  BookTitleQuery,
  BookTitleRecord,
  BookTitleUpdateInput,
} from "./titles-type";
