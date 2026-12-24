import {
  chainToFormSteps,
  toChainBody,
} from "@/services/modules/leave-policies/leave-policies-helper";
import type { HrSettings, HrSettingsUpdate } from "./hr-settings-type";
import type { HrSettingsFormValues } from "./hr-settings.schema";

/** The hr-settings module's pure helpers. */

/** The form's values from the effective settings. The server's fallback chain, a single `any`
 * step, reads as "any approver", which is what it is. */
export function hrSettingsToFormValues(settings: HrSettings): HrSettingsFormValues {
  const chain = settings.default_leave_approval_chain;
  const isAnyOnly = chain.length === 1 && chain[0]?.kind === "any";
  return {
    basis: settings.leave_year.basis,
    start_month: String(settings.leave_year.start_month),
    escalation_days: String(settings.escalation_days),
    coverage_min_ratio: String(settings.coverage_min_ratio),
    use_any_approver: isAnyOnly,
    default_leave_approval_chain: isAnyOnly ? [] : chainToFormSteps(chain),
  };
}

/** The whole object: the server accepts an unchanged leave year from either key (hr-leave §16),
 * and the anomaly rules this screen does not edit go back as they came. "Any approver" clears the
 * school chain (`null`), which falls back to the same single step. */
export function buildHrSettingsUpdate(
  values: HrSettingsFormValues,
  settings: HrSettings,
): HrSettingsUpdate {
  return {
    leave_year: { basis: values.basis, start_month: Number(values.start_month) },
    default_leave_approval_chain: values.use_any_approver
      ? null
      : toChainBody(values.default_leave_approval_chain),
    escalation_days: Number(values.escalation_days),
    coverage_min_ratio: Number(values.coverage_min_ratio),
    anomaly_rules: settings.anomaly_rules,
  };
}
