import { z } from "zod";

import { isIsoDate } from "@/lib/helpers";
import { Regex } from "@/lib/regex";
import { EXPENSE_PAYMENT_METHODS } from "@/services/modules/expenses/expenses-constant";
import { amountToCents } from "@/services/modules/ledger-entries/ledger-entries-helper";
import { MAINTENANCE_TYPES } from "./asset-maintenance-constant";

/** The messages both forms share, passed in translated. */
type SharedMessages = Record<
  "amountInvalid" | "dateInvalid" | "future" | "nextDueTooEarly",
  string
>;

export type MaintenanceFormMessages = SharedMessages & Record<"assetRequired", string>;
export type CompleteFormMessages = SharedMessages & Record<"categoryRequired", string>;

const SHARED_MESSAGE_KEYS: SharedMessages = {
  amountInvalid: "amountInvalid",
  dateInvalid: "dateInvalid",
  future: "future",
  nextDueTooEarly: "nextDueTooEarly",
};
export const MAINTENANCE_FORM_MESSAGE_KEYS: MaintenanceFormMessages = {
  ...SHARED_MESSAGE_KEYS,
  assetRequired: "assetRequired",
};
export const COMPLETE_FORM_MESSAGE_KEYS: CompleteFormMessages = {
  ...SHARED_MESSAGE_KEYS,
  categoryRequired: "categoryRequired",
};

/** What finance is sent. `""` is none. */
function costFields(messages: SharedMessages) {
  const amount = z
    .string()
    .trim()
    .refine((value) => value === "" || Regex.MONEY_AMOUNT.test(value), messages.amountInvalid);
  return {
    cost: amount,
    tax_amount: amount,
    expense_category_id: z.string(),
    payment_method: z.enum(["", ...EXPENSE_PAYMENT_METHODS]),
  };
}

const optionalDate = (messages: SharedMessages) =>
  z.string().refine((value) => value === "" || isIsoDate(value), messages.dateInvalid);

/** The day the work was done. `today` is the school's date; without it the server alone refuses a
 * future one. */
const performedDate = (messages: SharedMessages, today: string | undefined) =>
  z
    .string()
    .refine(isIsoDate, messages.dateInvalid)
    .refine((value) => today === undefined || value <= today, messages.future);

/** Reports a next due date that is not after the day the work was done. */
function checkNextDue(
  values: { performed_on: string; next_due_on: string },
  context: z.RefinementCtx,
  messages: SharedMessages,
) {
  const { performed_on: done, next_due_on: nextDue } = values;
  if (done !== "" && nextDue !== "" && nextDue <= done) {
    context.addIssue({ code: "custom", path: ["next_due_on"], message: messages.nextDueTooEarly });
  }
}

export interface MaintenanceFormRules {
  /** Only completed work has a date it was done on, and it must keep one. */
  isCompleted: boolean;
  today: string | undefined;
}

/** The schedule and edit form's schema, with the API's own field names. */
export function createMaintenanceFormSchema(
  messages: MaintenanceFormMessages,
  { isCompleted, today }: MaintenanceFormRules,
) {
  return z
    .object({
      asset_id: z.string().min(1, messages.assetRequired),
      maintenance_type: z.enum(MAINTENANCE_TYPES),
      description: z.string().trim(),
      scheduled_on: optionalDate(messages),
      performed_on: isCompleted ? performedDate(messages, today) : z.string(),
      next_due_on: optionalDate(messages),
      supplier_id: z.string(),
      ...costFields(messages),
    })
    .superRefine((values, context) => {
      checkNextDue(values, context, messages);
    });
}

export type MaintenanceFormValues = z.infer<ReturnType<typeof createMaintenanceFormSchema>>;

export interface CompleteFormRules {
  today: string | undefined;
  /** Whether a cost needs a category picked here: nothing else names one for it. */
  needsCategory: boolean;
}

/** The complete form's schema. A cost above zero needs a category, unless there is a default. */
export function createCompleteFormSchema(
  messages: CompleteFormMessages,
  { today, needsCategory }: CompleteFormRules,
) {
  return z
    .object({
      performed_on: performedDate(messages, today),
      next_due_on: optionalDate(messages),
      ...costFields(messages),
    })
    .superRefine((values, context) => {
      checkNextDue(values, context, messages);
      if (needsCategory && amountToCents(values.cost) > 0 && values.expense_category_id === "") {
        context.addIssue({
          code: "custom",
          path: ["expense_category_id"],
          message: messages.categoryRequired,
        });
      }
    });
}

export type CompleteFormValues = z.infer<ReturnType<typeof createCompleteFormSchema>>;

/** The cost fields the two forms share. */
export type CostFormValues = Pick<
  CompleteFormValues,
  "cost" | "tax_amount" | "expense_category_id" | "payment_method"
>;
