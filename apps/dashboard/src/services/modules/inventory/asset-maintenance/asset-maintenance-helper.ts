import type { QueryParams } from "@schoolhub/api-client";

import { EXPENSE_PAYMENT_METHODS } from "@/services/modules/expenses/expenses-constant";
import type { ExpenseStatus } from "@/services/modules/expenses/expenses-type";
import { amountToCents } from "@/services/modules/ledger-entries/ledger-entries-helper";
import { changedFields, toInventoryQueryParams } from "@/services/shared/inventory";
import type {
  CompleteFormValues,
  CostFormValues,
  MaintenanceFormValues,
} from "./asset-maintenance.schema";
import type {
  AssetMaintenanceCompleteInput,
  AssetMaintenanceInput,
  AssetMaintenanceQuery,
  AssetMaintenanceRecord,
  AssetMaintenanceStatus,
  AssetMaintenanceUpdateInput,
} from "./asset-maintenance-type";

/** The maintenance records' pure helpers: plain data in, plain data out. */

export function toAssetMaintenanceQueryParams(query: AssetMaintenanceQuery): QueryParams {
  return toInventoryQueryParams(query, {
    asset_id: query.assetId,
    campus_id: query.campusId,
    supplier_id: query.supplierId,
    next_due_before: query.nextDueBefore,
    status: query.status,
    maintenance_type: query.maintenanceType,
  });
}

/** Whether an amount is above zero, compared in whole cents. */
export function hasCost(amount: string | null | undefined): boolean {
  return amountToCents(amount ?? "") > 0;
}

/** After one of these, the cost can be changed and sent to finance again. */
const ENDED_EXPENSE_STATUSES: readonly (ExpenseStatus | null)[] = ["rejected", "reversed"];

/** Whether finance is dealing with the cost, which locks the fields it was sent. */
export function isWithFinance(
  record: Pick<AssetMaintenanceRecord, "expense_id" | "expense_status">,
): boolean {
  return record.expense_id !== null && !ENDED_EXPENSE_STATUSES.includes(record.expense_status);
}

/** The work is still to be done or under way. */
const OPEN_STATUSES: readonly AssetMaintenanceStatus[] = ["scheduled", "in_progress"];

/** Whether completing the record is still ahead, neither done nor canceled. */
export function isMaintenanceOpen({ status }: Pick<AssetMaintenanceRecord, "status">): boolean {
  return OPEN_STATUSES.includes(status);
}

/** The actions whose offer depends on the record; the server decides in the end. */
export type MaintenanceAction = "edit" | "start" | "complete" | "cancel" | "postExpense";

const ACTION_STATUSES: Readonly<Record<MaintenanceAction, readonly AssetMaintenanceStatus[]>> = {
  edit: ["scheduled", "in_progress", "completed"],
  start: ["scheduled"],
  complete: ["in_progress"],
  cancel: OPEN_STATUSES,
  postExpense: ["completed"],
};

export function isMaintenanceActionAllowed(
  action: MaintenanceAction,
  record: Pick<AssetMaintenanceRecord, "status" | "cost" | "expense_id" | "expense_status">,
): boolean {
  if (!ACTION_STATUSES[action].includes(record.status)) return false;
  return action !== "postExpense" || (hasCost(record.cost) && !isWithFinance(record));
}

const NO_COST: CostFormValues = {
  cost: "",
  tax_amount: "",
  expense_category_id: "",
  payment_method: "",
};

function recordToCostValues(record: AssetMaintenanceRecord): CostFormValues {
  return {
    cost: record.cost ?? "",
    tax_amount: record.tax_amount ?? "",
    expense_category_id: record.expense_category_id ?? "",
    // The gateway method is refused for an expense, so no record holds one.
    payment_method:
      EXPENSE_PAYMENT_METHODS.find((method) => method === record.payment_method) ?? "",
  };
}

function buildCostInput(values: CostFormValues) {
  return {
    cost: values.cost.trim() || null,
    tax_amount: values.tax_amount.trim() || null,
    expense_category_id: values.expense_category_id || null,
    payment_method: values.payment_method || null,
  };
}

export function defaultMaintenanceFormValues(assetId = ""): MaintenanceFormValues {
  return {
    asset_id: assetId,
    maintenance_type: "service",
    description: "",
    scheduled_on: "",
    performed_on: "",
    next_due_on: "",
    supplier_id: "",
    ...NO_COST,
  };
}

export function recordToMaintenanceFormValues(
  record: AssetMaintenanceRecord,
): MaintenanceFormValues {
  return {
    asset_id: record.asset_id,
    maintenance_type: record.maintenance_type,
    description: record.description ?? "",
    scheduled_on: record.scheduled_on ?? "",
    performed_on: record.performed_on ?? "",
    next_due_on: record.next_due_on ?? "",
    supplier_id: record.supplier_id ?? "",
    ...recordToCostValues(record),
  };
}

/** Form values -> the create body; a blank date, reference or amount is none. */
export function buildMaintenanceInput(values: MaintenanceFormValues): AssetMaintenanceInput {
  return {
    asset_id: values.asset_id,
    maintenance_type: values.maintenance_type,
    description: values.description.trim(),
    scheduled_on: values.scheduled_on || null,
    next_due_on: values.next_due_on || null,
    supplier_id: values.supplier_id || null,
    ...buildCostInput(values),
  };
}

/** An edit's PATCH body: only what differs from `initial`, the values the form started from. */
export function buildMaintenanceUpdateInput(
  values: MaintenanceFormValues,
  initial: MaintenanceFormValues,
): AssetMaintenanceUpdateInput {
  const body = (from: MaintenanceFormValues) => {
    const { asset_id: _assetId, ...fields } = buildMaintenanceInput(from);
    return { ...fields, performed_on: from.performed_on || null };
  };
  return changedFields(body(values), body(initial));
}

export function recordToCompleteFormValues(
  record: AssetMaintenanceRecord,
  today = "",
): CompleteFormValues {
  return {
    performed_on: today,
    next_due_on: record.next_due_on ?? "",
    ...recordToCostValues(record),
  };
}

/** The complete body: the date, and what differs from `initial`; the record keeps the rest. */
export function buildCompleteInput(
  values: CompleteFormValues,
  initial: CompleteFormValues,
): AssetMaintenanceCompleteInput {
  const body = (from: CompleteFormValues) => ({
    next_due_on: from.next_due_on || null,
    ...buildCostInput(from),
  });
  return { performed_on: values.performed_on, ...changedFields(body(values), body(initial)) };
}
