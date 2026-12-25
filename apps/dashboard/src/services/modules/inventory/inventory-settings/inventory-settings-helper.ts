import { ApiError } from "@schoolhub/api-client";

import { changedFields } from "@/services/shared/inventory";
import {
  APPROVAL_TIER_ERROR_KEYS,
  INVENTORY_SETTINGS_ERROR_FIELDS,
} from "./inventory-settings-constant";
import type {
  ApprovalTierFormValues,
  InventorySettingsFormValues,
} from "./inventory-settings.schema";
import type {
  ApprovalTier,
  InventorySettings,
  InventorySettingsInput,
} from "./inventory-settings-type";

/** The inventory settings' pure helpers: plain data in, plain data out. */

export function emptyApprovalTier(): ApprovalTierFormValues {
  return { up_to: "", role_ids: [] };
}

export function settingsToFormValues(settings: InventorySettings): InventorySettingsFormValues {
  return {
    asset_tag_pattern: settings.asset_tag_pattern,
    po_no_pattern: settings.po_no_pattern,
    po_auto_approve_limit: settings.po_auto_approve_limit,
    po_approval_tiers: settings.po_approval_tiers.map((tier) => ({
      up_to: tier.up_to ?? "",
      role_ids: tier.role_ids,
    })),
    drop_malformed_tiers: false,
    stock_requests_need_approval: settings.stock_requests_need_approval,
    default_expense_category_id: settings.default_expense_category_id ?? "",
  };
}

/** The tiers as the API stores them: the last one has no limit, whatever its hidden input held. */
export function toApprovalTiers(rows: readonly ApprovalTierFormValues[]): ApprovalTier[] {
  return rows.map((row, index) => ({
    up_to: index === rows.length - 1 ? null : row.up_to.trim(),
    role_ids: row.role_ids,
  }));
}

function toSettingsInput(values: InventorySettingsFormValues) {
  return {
    asset_tag_pattern: values.asset_tag_pattern.trim(),
    po_no_pattern: values.po_no_pattern.trim(),
    po_auto_approve_limit: values.po_auto_approve_limit.trim(),
    po_approval_tiers: toApprovalTiers(values.po_approval_tiers),
    stock_requests_need_approval: values.stock_requests_need_approval,
    default_expense_category_id: values.default_expense_category_id || null,
  };
}

/** Whether two readings of the settings hold the same approval tiers. */
export function hasSameTiers(before: InventorySettings, now: InventorySettings): boolean {
  const tiersOf = (settings: InventorySettings) => ({
    tiers: settings.po_approval_tiers,
    isMalformed: settings.po_approval_tiers_malformed,
  });
  return Object.keys(changedFields(tiersOf(now), tiersOf(before))).length === 0;
}

/** `started` with the approval tiers of `saved`. */
export function withSavedTiers(
  started: InventorySettings,
  saved: InventorySettings,
): InventorySettings {
  const { po_approval_tiers, po_approval_tiers_malformed } = saved;
  return { ...started, po_approval_tiers, po_approval_tiers_malformed };
}

/**
 * The form -> only the settings that differ from `current`: the API checks again every key it is
 * sent, so an untouched value it would now refuse must not block another change. Malformed
 * stored tiers read as an empty list, so replacing them with none is sent only when confirmed.
 */
export function buildSettingsChanges(
  values: InventorySettingsFormValues,
  current: InventorySettings,
): InventorySettingsInput {
  const changes: InventorySettingsInput = changedFields(
    toSettingsInput(values),
    toSettingsInput(settingsToFormValues(current)),
  );
  if (
    current.po_approval_tiers_malformed &&
    values.drop_malformed_tiers &&
    values.po_approval_tiers.length === 0
  ) {
    changes.po_approval_tiers = [];
  }
  return changes;
}

const TIER_ROLES_FIELD = /^po_approval_tiers\.\d+\.role_ids$/;

/** A refused tier role with `message` in place of the API's reason, which names roles by id. */
export function withReadableRoleErrors(error: unknown, message: string): unknown {
  if (!(error instanceof ApiError)) return error;
  return new ApiError({
    code: error.code,
    message: error.message,
    status: error.status,
    url: error.url,
    details: error.details.map((detail) =>
      TIER_ROLES_FIELD.test(detail.field ?? "") ? { ...detail, issue: message } : detail,
    ),
    requestId: error.requestId,
    meta: error.meta,
    retryAfter: error.retryAfter,
  });
}

/** The paths a server error may name on the form, with each tier on screen
 * (`po_approval_tiers.<n>.up_to`). The last tier has no limit input, so an error on its limit is
 * the form's message. */
export function settingsErrorFields(tierCount: number): string[] {
  const tiers = Array.from({ length: tierCount }, (_, index) =>
    APPROVAL_TIER_ERROR_KEYS.filter((key) => key !== "up_to" || index < tierCount - 1).map(
      (key) => `po_approval_tiers.${index}.${key}`,
    ),
  );
  return [...INVENTORY_SETTINGS_ERROR_FIELDS, ...tiers.flat()];
}
