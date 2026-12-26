import { changedFields } from "@/lib/helpers";
import { blankToNull, isoToMonth, monthToIso } from "@/services/shared/transport";
import type {
  TransportExpenseCategories,
  TransportExpenseCategory,
  TransportSettings,
  TransportSettingsUpdate,
} from "./transport-settings-type";
import type { TransportSettingsFormValues } from "./transport-settings.schema";

/** The transport-settings module's pure helpers. */

export function transportSettingsToFormValues(
  settings: TransportSettings,
): TransportSettingsFormValues {
  return {
    part_month: settings.part_month,
    require_approval: settings.require_approval,
    fee_head_id: settings.fee_head_id ?? "",
    billing_starts_on: isoToMonth(settings.billing_starts_on),
    default_expense_category_id: settings.default_expense_category_id ?? "",
  };
}

const toInput = (values: TransportSettingsFormValues) => ({
  part_month: values.part_month,
  require_approval: values.require_approval,
  fee_head_id: blankToNull(values.fee_head_id),
  billing_starts_on: monthToIso(values.billing_starts_on),
  default_expense_category_id: blankToNull(values.default_expense_category_id),
});

/** Only what differs from `saved`: another manager's change to a field left alone survives, and
 * a viewer who may not change the approval rule never sends it. */
export function buildTransportSettingsUpdate(
  values: TransportSettingsFormValues,
  saved: TransportSettings,
): TransportSettingsUpdate {
  return changedFields(toInput(values), toInput(transportSettingsToFormValues(saved)));
}

/** An expense category list as the forms read it. The server always sends `finance_enabled`, so a
 * response without it throws rather than be read as finance off. */
export function toExpenseCategories({
  data,
  meta,
}: {
  data: TransportExpenseCategory[];
  meta?: { [key: string]: unknown };
}): TransportExpenseCategories {
  const financeEnabled = meta?.finance_enabled;
  if (typeof financeEnabled !== "boolean") {
    throw new Error("The expense categories response carried no finance_enabled.");
  }
  return { financeEnabled, categories: data };
}
