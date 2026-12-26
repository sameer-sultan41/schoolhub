import { z } from "zod";

import { Regex } from "@/lib/regex";
import { amountToCents } from "@/services/modules/ledger-entries/ledger-entries-helper";
import {
  APPROVAL_TIERS_MAX,
  NUMBER_PATTERN_MAX,
  TIER_ROLES_MAX,
} from "./inventory-settings-constant";

/** The settings form's messages, passed in translated. */
export type InventorySettingsFormMessages = Record<
  | "required"
  | "tooLong"
  | "sequenceMissing"
  | "amountInvalid"
  | "notAscending"
  | "belowAutoApprove"
  | "rolesRequired"
  | "tooManyRoles",
  string
>;

export const INVENTORY_SETTINGS_FORM_MESSAGE_KEYS: InventorySettingsFormMessages = {
  required: "required",
  tooLong: "tooLong",
  sequenceMissing: "sequenceMissing",
  amountInvalid: "amountInvalid",
  notAscending: "notAscending",
  belowAutoApprove: "belowAutoApprove",
  rolesRequired: "rolesRequired",
  tooManyRoles: "tooManyRoles",
};

/** The settings form's schema, with the API's own field names. The server checks the rest of a
 * pattern (unknown tokens, the length of the numbers it makes). */
export function createInventorySettingsFormSchema(messages: InventorySettingsFormMessages) {
  const pattern = z
    .string()
    .trim()
    .min(1, messages.required)
    .max(NUMBER_PATTERN_MAX, messages.tooLong)
    .refine((value) => value === "" || Regex.SEQUENCE_TOKEN.test(value), messages.sequenceMissing);
  // `""` on the last tier: it has no limit.
  const tier = z.object({
    up_to: z.string().trim(),
    role_ids: z
      .array(z.string())
      .min(1, messages.rolesRequired)
      .max(TIER_ROLES_MAX, messages.tooManyRoles),
  });

  return z
    .object({
      asset_tag_pattern: pattern,
      po_no_pattern: pattern,
      po_auto_approve_limit: z.string().trim().regex(Regex.MONEY_AMOUNT, messages.amountInvalid),
      po_approval_tiers: z.array(tier).max(APPROVAL_TIERS_MAX),
      /** Confirms replacing stored tiers that cannot be used with none. */
      drop_malformed_tiers: z.boolean(),
      stock_requests_need_approval: z.boolean(),
      /** `""` is no default category. */
      default_expense_category_id: z.string(),
    })
    .superRefine((values, ctx) => {
      const limit = values.po_auto_approve_limit;
      let floor = Regex.MONEY_AMOUNT.test(limit) ? amountToCents(limit) : null;
      values.po_approval_tiers.slice(0, -1).forEach((row, index) => {
        const path = ["po_approval_tiers", index, "up_to"];
        if (!Regex.MONEY_AMOUNT.test(row.up_to)) {
          ctx.addIssue({ code: "custom", path, message: messages.amountInvalid });
          return;
        }
        const cents = amountToCents(row.up_to);
        if (floor !== null && cents <= floor) {
          const message = index === 0 ? messages.belowAutoApprove : messages.notAscending;
          ctx.addIssue({ code: "custom", path, message });
        }
        floor = cents;
      });
    });
}

export const inventorySettingsFormSchema = createInventorySettingsFormSchema(
  INVENTORY_SETTINGS_FORM_MESSAGE_KEYS,
);
export type InventorySettingsFormValues = z.infer<typeof inventorySettingsFormSchema>;
export type ApprovalTierFormValues = InventorySettingsFormValues["po_approval_tiers"][number];
