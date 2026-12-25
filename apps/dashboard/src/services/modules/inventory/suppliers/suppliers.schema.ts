import { z } from "zod";

import {
  SUPPLIER_CONTACT_PERSON_MAX,
  SUPPLIER_EMAIL_MAX,
  SUPPLIER_NAME_MAX,
  SUPPLIER_PHONE_MAX,
  SUPPLIER_TAGS,
  SUPPLIER_TAX_NO_MAX,
} from "./suppliers-constant";

/** The supplier form's messages, passed in translated. */
export type SupplierFormMessages = Record<"required" | "tooLong" | "emailInvalid", string>;

export const SUPPLIER_FORM_MESSAGE_KEYS: SupplierFormMessages = {
  required: "required",
  tooLong: "tooLong",
  emailInvalid: "emailInvalid",
};

/** The supplier form's schema, with the API's own field names. */
export function createSupplierFormSchema(messages: SupplierFormMessages) {
  const text = (max: number) => z.string().trim().max(max, messages.tooLong);
  return z.object({
    name: text(SUPPLIER_NAME_MAX).min(1, messages.required),
    contact_person: text(SUPPLIER_CONTACT_PERSON_MAX),
    phone: text(SUPPLIER_PHONE_MAX),
    email: text(SUPPLIER_EMAIL_MAX).refine(
      (value) => value === "" || z.email().safeParse(value).success,
      messages.emailInvalid,
    ),
    address: z.string().trim(),
    tax_no: text(SUPPLIER_TAX_NO_MAX),
    categories: z.array(z.enum(SUPPLIER_TAGS)),
  });
}

export const supplierFormSchema = createSupplierFormSchema(SUPPLIER_FORM_MESSAGE_KEYS);
export type SupplierFormValues = z.infer<typeof supplierFormSchema>;
