import { z } from "zod";
import { Regex } from "@/lib/regex";
import { COPY_ACCESSION_MAX, COPY_BARCODE_MAX, COPY_SHELF_MAX } from "./copies-constant";

/** The copy form's schema, with the API's own field names. */

export type CopyFormMessages = Record<"required" | "priceInvalid", string>;

export interface CopyFormSchemaOptions {
  /** True on an edit: only a new copy may leave the number to the API. */
  accessionRequired: boolean;
}

export function createCopyFormSchema(
  messages: CopyFormMessages,
  { accessionRequired }: CopyFormSchemaOptions,
) {
  return z.object({
    accession_no: z
      .string()
      .trim()
      .min(accessionRequired ? 1 : 0, messages.required)
      .max(COPY_ACCESSION_MAX),
    barcode: z.string().max(COPY_BARCODE_MAX),
    /** `""` for a copy every campus shares. */
    campus_id: z.string(),
    shelf_location: z.string().max(COPY_SHELF_MAX),
    purchase_date: z.string(),
    purchase_price: z
      .string()
      .trim()
      .refine((value) => value === "" || Regex.MONEY_AMOUNT.test(value), messages.priceInvalid),
    condition: z.string().min(1, messages.required),
    status: z.string().min(1, messages.required),
  });
}

export type CopyFormValues = z.infer<ReturnType<typeof createCopyFormSchema>>;
