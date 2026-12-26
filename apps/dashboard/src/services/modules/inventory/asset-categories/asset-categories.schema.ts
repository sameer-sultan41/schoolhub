import { z } from "zod";

import { Regex } from "@/lib/regex";
import { ASSET_CATEGORY_NAME_MAX } from "./asset-categories-constant";

/** The category form's messages, passed in translated. */
export type AssetCategoryFormMessages = Record<"required" | "tooLong" | "rateInvalid", string>;

export const ASSET_CATEGORY_FORM_MESSAGE_KEYS: AssetCategoryFormMessages = {
  required: "required",
  tooLong: "tooLong",
  rateInvalid: "rateInvalid",
};

/** The category form's schema, with the API's own field names. `""` is no parent and no rate. */
export function createAssetCategoryFormSchema(messages: AssetCategoryFormMessages) {
  return z.object({
    name: z
      .string()
      .trim()
      .min(1, messages.required)
      .max(ASSET_CATEGORY_NAME_MAX, messages.tooLong),
    parent_id: z.string(),
    depreciation_rate: z
      .string()
      .trim()
      .refine((value) => value === "" || Regex.PERCENT.test(value), messages.rateInvalid),
  });
}

export const assetCategoryFormSchema = createAssetCategoryFormSchema(
  ASSET_CATEGORY_FORM_MESSAGE_KEYS,
);
export type AssetCategoryFormValues = z.infer<typeof assetCategoryFormSchema>;
