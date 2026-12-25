import {
  createCategory,
  deleteCategory,
  fetchAllCategories,
  fetchCategoryPage,
  updateCategory,
} from "./categories-service";

export const BookCategoriesService = {
  fetchCategoryPage,
  fetchAllCategories,
  createCategory,
  updateCategory,
  deleteCategory,
};
export type { BookCategoryInput, BookCategoryQuery, BookCategoryRecord } from "./categories-type";
