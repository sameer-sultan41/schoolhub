import { z } from "zod";
import { Regex } from "@/lib/regex";
import {
  TITLE_EDITION_MAX,
  TITLE_ISBN_MAX,
  TITLE_LANGUAGE_MAX,
  TITLE_PUBLISHER_MAX,
  TITLE_TEXT_MAX,
} from "./titles-constant";

/** The title form's schema, with the API's own field names. The ISBN's check digit and the
 * latest year allowed are the API's to judge; its refusal shows under the field. */

export type TitleFormMessages = Record<"required" | "yearInvalid", string>;

export function createTitleFormSchema(messages: TitleFormMessages) {
  return z.object({
    title: z.string().trim().min(1, messages.required).max(TITLE_TEXT_MAX),
    subtitle: z.string().max(TITLE_TEXT_MAX),
    authors: z.string().trim().min(1, messages.required).max(TITLE_TEXT_MAX),
    isbn: z.string().max(TITLE_ISBN_MAX),
    publisher: z.string().max(TITLE_PUBLISHER_MAX),
    edition: z.string().max(TITLE_EDITION_MAX),
    publication_year: z
      .string()
      .trim()
      .refine((value) => value === "" || Regex.POSITIVE_INTEGER.test(value), messages.yearInvalid),
    language: z.string().max(TITLE_LANGUAGE_MAX),
    /** `""` for no category. */
    book_category_id: z.string(),
    /** `""` for no cover. */
    cover_file_id: z.string(),
    description: z.string(),
  });
}

export type TitleFormValues = z.infer<ReturnType<typeof createTitleFormSchema>>;
