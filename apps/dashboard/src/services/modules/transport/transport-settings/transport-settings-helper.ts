import { changedFields } from "@/lib/helpers";
import { blankToNull } from "@/services/shared/transport";
import type { TransportSettings, TransportSettingsUpdate } from "./transport-settings-type";
import type { TransportSettingsFormValues } from "./transport-settings.schema";

/** The transport-settings module's pure helpers. */

export function transportSettingsToFormValues(
  settings: TransportSettings,
): TransportSettingsFormValues {
  return {
    part_month: settings.part_month,
    require_approval: settings.require_approval,
    fee_head_id: settings.fee_head_id ?? "",
  };
}

const toBody = (values: TransportSettingsFormValues) => ({
  ...values,
  fee_head_id: blankToNull(values.fee_head_id),
});

/** Only what differs from `saved`: another manager's change to a field left alone survives, and
 * a viewer who may not change the approval rule never sends it. */
export function buildTransportSettingsUpdate(
  values: TransportSettingsFormValues,
  saved: TransportSettings,
): TransportSettingsUpdate {
  return changedFields(toBody(values), toBody(transportSettingsToFormValues(saved)));
}
