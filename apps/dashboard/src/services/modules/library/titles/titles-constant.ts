import { FILTER_ALL } from "@/lib/constants";
import { isUuid } from "@/lib/helpers";
import type { BookTitleQuery } from "./titles-type";

/** The catalogue titles' constants. Reads live under `LIBRARY_QUERY_MODULE`. */
export const TITLES_RESOURCE = "titles";

/** The columns' lengths (`BookTitle`, `apps/api/apps/library/models.py`). */
export const TITLE_TEXT_MAX = 255;
export const TITLE_ISBN_MAX = 20;
export const TITLE_PUBLISHER_MAX = 150;
export const TITLE_EDITION_MAX = 50;
export const TITLE_LANGUAGE_MAX = 50;
/** A year's digits; the API refuses one after next year. */
export const TITLE_YEAR_DIGITS = 4;

export const TITLE_QUERY_FIELDS: ReadonlyArray<readonly [keyof BookTitleQuery, string]> = [
  ["categoryId", "category_id"],
  ["available", "available"],
];

/** Column id -> `BookTitleViewSet.ordering_fields`. */
export const TITLES_SORT_FIELD: Readonly<Record<string, string>> = {
  title: "title",
  authors: "authors",
  publication_year: "publication_year",
  available_copies: "available_copies",
};
export const TITLES_SORTABLE_IDS = Object.keys(TITLES_SORT_FIELD);
export const TITLES_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "title", desc: false },
];

/** The table's row-actions column id: hidden for a viewer with no title action. */
export const TITLES_ACTIONS_COLUMN_ID = "actions";

/** The availability filter's values (besides `all`). */
export const TITLE_AVAILABILITY = { available: "available", none: "none" } as const;
const AVAILABILITY_VALUES: readonly string[] = [FILTER_ALL, ...Object.values(TITLE_AVAILABILITY)];

/** The directory's URL filters (`useDataGridUrlState`). */
export const TITLES_URL_FILTERS = {
  category: { default: "", isValid: isUuid },
  availability: {
    default: FILTER_ALL,
    isValid: (value: string) => AVAILABILITY_VALUES.includes(value),
  },
};

/** The URL key holding the title whose detail sheet is open. */
export const TITLE_DETAIL_URL_KEY = "book";

/** The form's fields a server error may name; any other is the form's message. */
export const TITLE_ERROR_FIELDS = [
  "title",
  "subtitle",
  "authors",
  "isbn",
  "publisher",
  "edition",
  "publication_year",
  "language",
  "book_category_id",
  "cover_file_id",
  "description",
] as const;

/** The downloaded file's name, without its extension. */
export const TITLE_EXPORT_FILENAME = "library-catalogue";

/** The import file's columns (`titles/services/import_titles.py`). */
export const TITLE_IMPORT_REQUIRED_COLUMNS = ["title", "authors"] as const;
export const TITLE_IMPORT_OPTIONAL_COLUMNS = [
  "subtitle",
  "isbn",
  "publisher",
  "edition",
  "publication_year",
  "language",
  "description",
  "category",
  "copies",
  "accession_no",
  "barcode",
  "campus_code",
  "shelf_location",
  "purchase_date",
  "purchase_price",
  "condition",
] as const;
/** The user's id is appended, so another user of the tab never picks up this import. */
export const TITLE_IMPORT_JOB_STORAGE_PREFIX = "schoolhub:library-title-import-job:";

/** The longest question the AI search takes (`BookTitleAskSerializer`). */
export const TITLE_QUESTION_MAX = 255;

/** The query-key resource of the merge dialog's title search. */
export const MERGE_PICKER_RESOURCE = "merge-picker";
export const MERGE_PICKER_PAGE_SIZE = 20;
