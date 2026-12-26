import { z } from "zod";

import { isIsoDate } from "@/lib/helpers";
import { Regex } from "@/lib/regex";
import {
  ASSET_CONDITIONS,
  ASSET_NAME_MAX,
  ASSET_SERIAL_NO_MAX,
  ASSET_TAG_MAX,
} from "./assets-constant";

/** The asset form's messages, passed in translated. */
export type AssetFormMessages = Record<
  "required" | "tooLong" | "amountInvalid" | "dateInvalid",
  string
>;

export const ASSET_FORM_MESSAGE_KEYS: AssetFormMessages = {
  required: "required",
  tooLong: "tooLong",
  amountInvalid: "amountInvalid",
  dateInvalid: "dateInvalid",
};

/** The asset form's schema, with the API's own field names. `""` is none. An asset keeps a tag, so
 * only a new one may leave it blank. */
export function createAssetFormSchema(messages: AssetFormMessages, { isNew }: { isNew: boolean }) {
  const text = (max: number) => z.string().trim().max(max, messages.tooLong);
  const date = z.string().refine((value) => value === "" || isIsoDate(value), messages.dateInvalid);
  return z.object({
    asset_tag: text(ASSET_TAG_MAX).refine((value) => isNew || value !== "", messages.required),
    name: text(ASSET_NAME_MAX).min(1, messages.required),
    asset_category_id: z.string(),
    serial_no: text(ASSET_SERIAL_NO_MAX),
    campus_id: z.string().min(1, messages.required),
    supplier_id: z.string(),
    purchase_date: date,
    purchase_cost: z
      .string()
      .trim()
      .refine((value) => value === "" || Regex.MONEY_AMOUNT.test(value), messages.amountInvalid),
    warranty_expiry: date,
    condition: z.enum(ASSET_CONDITIONS),
    photo_file_id: z.string(),
  });
}

export type AssetFormValues = z.infer<ReturnType<typeof createAssetFormSchema>>;

/** The assignment form's messages, passed in translated. */
export type AssignFormMessages = Record<
  "staffRequired" | "roomRequired" | "dateInvalid" | "future" | "dueBeforeAssigned",
  string
>;

export const ASSIGN_FORM_MESSAGE_KEYS: AssignFormMessages = {
  staffRequired: "staffRequired",
  roomRequired: "roomRequired",
  dateInvalid: "dateInvalid",
  future: "future",
  dueBeforeAssigned: "dueBeforeAssigned",
};

/** The assignment form's schema. `today` is the school's date; without it the server alone refuses
 * a future date. */
export function createAssignFormSchema(messages: AssignFormMessages, today: string | undefined) {
  return z
    .object({
      assignee_type: z.enum(["staff", "room"]),
      staff_id: z.string(),
      room_id: z.string(),
      assigned_on: z
        .string()
        .refine(isIsoDate, messages.dateInvalid)
        .refine((value) => today === undefined || value <= today, messages.future),
      due_back_on: z
        .string()
        .refine((value) => value === "" || isIsoDate(value), messages.dateInvalid),
    })
    .superRefine((values, context) => {
      if (values.assignee_type === "staff" && values.staff_id === "") {
        context.addIssue({ code: "custom", path: ["staff_id"], message: messages.staffRequired });
      }
      if (values.assignee_type === "room" && values.room_id === "") {
        context.addIssue({ code: "custom", path: ["room_id"], message: messages.roomRequired });
      }
      if (values.due_back_on !== "" && values.due_back_on < values.assigned_on) {
        context.addIssue({
          code: "custom",
          path: ["due_back_on"],
          message: messages.dueBeforeAssigned,
        });
      }
    });
}

export type AssignFormValues = z.infer<ReturnType<typeof createAssignFormSchema>>;
