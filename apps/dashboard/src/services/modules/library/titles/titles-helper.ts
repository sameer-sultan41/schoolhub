import { TITLE_AVAILABILITY } from "./titles-constant";
import type { TitleFormValues } from "./titles.schema";
import type { BookTitleInput, BookTitleRecord, BookTitleUpdateInput } from "./titles-type";

/** The catalogue titles' pure helpers: plain data in, plain data out. */

/** The availability filter -> `?available=` (`undefined` for "all"). */
export function availabilityToFlag(value: string): boolean | undefined {
  if (value === TITLE_AVAILABILITY.available) return true;
  return value === TITLE_AVAILABILITY.none ? false : undefined;
}

export function defaultTitleFormValues(): TitleFormValues {
  return {
    title: "",
    subtitle: "",
    authors: "",
    isbn: "",
    publisher: "",
    edition: "",
    publication_year: "",
    language: "",
    book_category_id: "",
    cover_file_id: "",
    description: "",
  };
}

export function recordToTitleFormValues(record: BookTitleRecord): TitleFormValues {
  return {
    title: record.title,
    subtitle: record.subtitle ?? "",
    authors: record.authors,
    isbn: record.isbn ?? "",
    publisher: record.publisher ?? "",
    edition: record.edition ?? "",
    publication_year: record.publication_year?.toString() ?? "",
    language: record.language ?? "",
    book_category_id: record.book_category_id ?? "",
    cover_file_id: record.cover_file_id ?? "",
    description: record.description ?? "",
  };
}

/** Every field goes out: blank text as `""`, which clears it, and a blank year, category or
 * cover as null. */
export function buildTitleInput(values: TitleFormValues): BookTitleInput {
  const year = values.publication_year.trim();
  return {
    title: values.title.trim(),
    subtitle: values.subtitle.trim(),
    authors: values.authors.trim(),
    isbn: values.isbn.trim(),
    publisher: values.publisher.trim(),
    edition: values.edition.trim(),
    publication_year: year === "" ? null : Number(year),
    language: values.language.trim(),
    book_category_id: values.book_category_id || null,
    cover_file_id: values.cover_file_id || null,
    description: values.description.trim(),
  };
}

/** An edit's body: the category and the cover only when changed, so an old reference the API
 * would no longer accept can't block an unrelated edit. */
export function buildTitleUpdate(
  values: TitleFormValues,
  record: BookTitleRecord,
): BookTitleUpdateInput {
  const { book_category_id, cover_file_id, ...fields } = buildTitleInput(values);
  const update: BookTitleUpdateInput = fields;
  if (book_category_id !== (record.book_category_id ?? null)) {
    update.book_category_id = book_category_id;
  }
  if (cover_file_id !== (record.cover_file_id ?? null)) update.cover_file_id = cover_file_id;
  return update;
}
