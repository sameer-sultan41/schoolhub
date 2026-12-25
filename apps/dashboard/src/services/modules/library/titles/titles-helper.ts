import { changedFields } from "@/lib/helpers";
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

/** An edit's body: only what differs from `record`, the title the form opened with. An old category
 * or cover the API would now refuse can't block an unrelated edit. */
export function buildTitleUpdate(
  values: TitleFormValues,
  record: BookTitleRecord,
): BookTitleUpdateInput {
  return changedFields(buildTitleInput(values), buildTitleInput(recordToTitleFormValues(record)));
}
