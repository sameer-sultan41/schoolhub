import type { QueryParams } from "@schoolhub/api-client";

import { copyMappedFields } from "@/lib/helpers";
import { blankToNull, enumFilter, expiryWarningLimit } from "@/services/shared/transport";
import {
  DEFAULT_MAINTENANCE_TYPE,
  MAINTENANCE_QUERY_FIELDS,
  MAINTENANCE_STATUSES,
  MAINTENANCE_TYPES,
} from "./maintenance-constant";
import type {
  CompleteMaintenanceInput,
  MaintenanceQuery,
  MaintenanceRecord,
  MaintenanceUpdateInput,
} from "./maintenance-type";
import type { CompleteMaintenanceFormValues, MaintenanceFormValues } from "./maintenance.schema";

/** The vehicle-maintenance module's pure helpers. */

/** The list's query string: only the filters given are sent. */
export function toMaintenanceQueryParams(query: MaintenanceQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    MAINTENANCE_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

/** The URL's filter values as the query's. */
export function toMaintenanceFilters(
  filters: Record<"status" | "type" | "vehicle" | "campus" | "due" | "from" | "to", string>,
  today: string,
) {
  return {
    status: enumFilter(MAINTENANCE_STATUSES, filters.status),
    maintenanceType: enumFilter(MAINTENANCE_TYPES, filters.type),
    vehicleId: filters.vehicle || undefined,
    campusId: filters.campus || undefined,
    nextDueOnLte: filters.due === "" ? undefined : expiryWarningLimit(today),
    performedOnGte: filters.from || undefined,
    performedOnLte: filters.to || undefined,
  };
}

/** Whether a job can still be edited, completed or canceled: finished work is final. */
export const isOpenJob = ({ status }: Pick<MaintenanceRecord, "status">) =>
  status === "scheduled" || status === "in_progress";

/** Whether a completed job has a cost that finance never received, because it was off. */
export const isCostUnsent = (job: Pick<MaintenanceRecord, "status" | "cost" | "expense_id">) =>
  job.status === "completed" && Number(job.cost ?? 0) > 0 && job.expense_id === null;

export function maintenanceToFormValues(record?: MaintenanceRecord): MaintenanceFormValues {
  return {
    vehicle_id: record?.vehicle_id ?? "",
    maintenance_type: record?.maintenance_type ?? DEFAULT_MAINTENANCE_TYPE,
    description: record?.description ?? "",
    supplier_id: record?.supplier_id ?? "",
    scheduled_on: record?.scheduled_on ?? "",
    repeat_months: record?.repeat_months ? String(record.repeat_months) : "",
  };
}

/** The editable part of a job. The workshop is sent only when it changed: while inventory is off
 * the API refuses one, and hides the one on file. */
export function buildMaintenanceInput(
  values: MaintenanceFormValues,
  record?: MaintenanceRecord,
): MaintenanceUpdateInput {
  const supplierId = blankToNull(values.supplier_id);
  return {
    maintenance_type: values.maintenance_type,
    description: values.description,
    ...(supplierId === (record?.supplier_id ?? null) ? {} : { supplier_id: supplierId }),
    scheduled_on: blankToNull(values.scheduled_on),
    repeat_months: values.repeat_months === "" ? null : Number(values.repeat_months),
  };
}

/** The completion form for a job done today; its first day off the road, once started, is kept. */
export function completeMaintenanceDefaults(
  record: MaintenanceRecord,
  today: string,
): CompleteMaintenanceFormValues {
  return {
    performed_on: today,
    down_from: record.down_from ?? "",
    down_until: "",
    odometer_km: "",
    cost: "",
    tax_amount: "",
    expense_category_id: "",
    payment_method: "",
  };
}

export const hasCost = (cost: string) => Number(cost) > 0;

/** The `:complete` body: only what was filled in, and finance's fields only when they were asked. */
export function buildCompleteInput(
  values: CompleteMaintenanceFormValues,
  { asksFinance }: { asksFinance: boolean },
): CompleteMaintenanceInput {
  const given = {
    performed_on: values.performed_on,
    down_from: values.down_from,
    down_until: values.down_until,
    cost: values.cost,
    ...(asksFinance
      ? {
          tax_amount: values.tax_amount,
          expense_category_id: values.expense_category_id,
          payment_method: values.payment_method,
        }
      : {}),
  };
  return {
    ...(Object.fromEntries(
      Object.entries(given).filter(([, value]) => value !== ""),
    ) as CompleteMaintenanceInput),
    ...(values.odometer_km === "" ? {} : { odometer_km: Number(values.odometer_km) }),
  };
}
