import { z } from "zod";

import { Regex } from "@/lib/regex";
import { EXPENSE_PAYMENT_METHODS } from "@/services/modules/expenses/expenses-constant";
import { isBlankOrDate, isBlankOrMoney } from "@/services/shared/transport";
import { MAINTENANCE_TYPES, ODOMETER_KM_MAX, REPEAT_MONTHS_MAX } from "./maintenance-constant";
import type { ExpensePaymentMethod } from "@/services/modules/expenses/expenses-type";
import type { MaintenanceType } from "./maintenance-type";

/** The maintenance forms, with the API's field names; a blank is a value not given. */

export type MaintenanceFormMessages = Record<
  "vehicleRequired" | "dateInvalid" | "monthsInvalid",
  string
>;

export function createMaintenanceFormSchema(messages: MaintenanceFormMessages) {
  return z.object({
    vehicle_id: z.string().min(1, messages.vehicleRequired),
    maintenance_type: z.enum(MAINTENANCE_TYPES as [MaintenanceType, ...MaintenanceType[]]),
    description: z.string().trim(),
    supplier_id: z.string(),
    scheduled_on: z.string().refine(isBlankOrDate, messages.dateInvalid),
    repeat_months: z
      .string()
      .trim()
      .refine(
        (value) =>
          value === "" ||
          (Regex.POSITIVE_INTEGER.test(value) && Number(value) <= REPEAT_MONTHS_MAX),
        messages.monthsInvalid,
      ),
  });
}
export type MaintenanceFormValues = z.infer<ReturnType<typeof createMaintenanceFormSchema>>;

export function createStartMaintenanceSchema(messages: { dateInvalid: string }) {
  return z.object({ down_from: z.string().regex(Regex.ISO_DATE, messages.dateInvalid) });
}
export type StartMaintenanceFormValues = z.infer<ReturnType<typeof createStartMaintenanceSchema>>;

const isOdometer = (value: string) =>
  Regex.NON_NEGATIVE_INTEGER.test(value) && Number(value) <= ODOMETER_KM_MAX;

export type CompleteMaintenanceMessages = Record<
  "dateInvalid" | "amountInvalid" | "odometerInvalid",
  string
>;

/** What finance requires is left to the server: only it knows whether finance is on. */
export function createCompleteMaintenanceSchema(messages: CompleteMaintenanceMessages) {
  const optionalDate = z.string().refine(isBlankOrDate, messages.dateInvalid);
  const amount = z.string().trim().refine(isBlankOrMoney, messages.amountInvalid);
  return z.object({
    performed_on: optionalDate,
    down_from: optionalDate,
    down_until: optionalDate,
    odometer_km: z
      .string()
      .trim()
      .refine((value) => value === "" || isOdometer(value), messages.odometerInvalid),
    cost: amount,
    tax_amount: amount,
    expense_category_id: z.string(),
    payment_method: z.enum([
      "",
      ...(EXPENSE_PAYMENT_METHODS as [ExpensePaymentMethod, ...ExpensePaymentMethod[]]),
    ]),
  });
}
export type CompleteMaintenanceFormValues = z.infer<
  ReturnType<typeof createCompleteMaintenanceSchema>
>;

export function createCorrectOdometerSchema(messages: { odometerInvalid: string }) {
  return z.object({ odometer_km: z.string().trim().refine(isOdometer, messages.odometerInvalid) });
}
export type CorrectOdometerFormValues = z.infer<ReturnType<typeof createCorrectOdometerSchema>>;
