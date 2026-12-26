import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toExpenseCategories } from "@/services/modules/transport/transport-settings/transport-settings-helper";
import type {
  TransportExpenseCategories,
  TransportExpenseCategory,
} from "@/services/modules/transport/transport-settings/transport-settings-type";
import { toMaintenanceQueryParams } from "./maintenance-helper";
import type {
  CompleteMaintenanceInput,
  MaintenanceCreateInput,
  MaintenanceQuery,
  MaintenanceRecord,
  MaintenanceUpdateInput,
} from "./maintenance-type";

/** The maintenance API calls (`/vehicle-maintenance`), reached through
 * `Services.vehicleMaintenance.*`. */

export async function fetchMaintenancePage(
  query: MaintenanceQuery,
): Promise<Page<MaintenanceRecord>> {
  return fetchPage<MaintenanceRecord>(apiClient, endpoints.vehicleMaintenance.list, {
    query: toMaintenanceQueryParams(query),
  });
}

export async function createMaintenance(input: MaintenanceCreateInput): Promise<MaintenanceRecord> {
  const { data } = await apiClient.post<MaintenanceRecord>(
    endpoints.vehicleMaintenance.list,
    input,
  );
  return data;
}

export async function updateMaintenance(
  id: string,
  input: MaintenanceUpdateInput,
): Promise<MaintenanceRecord> {
  const { data } = await apiClient.patch<MaintenanceRecord>(
    endpoints.vehicleMaintenance.detail(id),
    input,
  );
  return data;
}

/** Takes the vehicle off the road from `downFrom`. */
export async function startMaintenance(id: string, downFrom: string): Promise<MaintenanceRecord> {
  const { data } = await apiClient.post<MaintenanceRecord>(endpoints.vehicleMaintenance.start(id), {
    down_from: downFrom,
  });
  return data;
}

/** Records the work and sends its cost to finance, once per `idempotencyKey`. A cost with a null
 * `expense_id` in the reply was not sent, because finance is off. */
export async function completeMaintenance(
  id: string,
  input: CompleteMaintenanceInput,
  idempotencyKey: string,
): Promise<MaintenanceRecord> {
  const { data } = await apiClient.post<MaintenanceRecord>(
    endpoints.vehicleMaintenance.complete(id),
    input,
    { idempotencyKey },
  );
  return data;
}

export async function cancelMaintenance(id: string): Promise<MaintenanceRecord> {
  const { data } = await apiClient.post<MaintenanceRecord>(endpoints.vehicleMaintenance.cancel(id));
  return data;
}

/** Fixes the reading of completed work. */
export async function correctOdometer(id: string, odometerKm: number): Promise<MaintenanceRecord> {
  const { data } = await apiClient.post<MaintenanceRecord>(
    endpoints.vehicleMaintenance.correctOdometer(id),
    { odometer_km: odometerKm },
  );
  return data;
}

/** The active expense categories, unpaginated, and whether finance is on. */
export async function fetchMaintenanceExpenseCategories(): Promise<TransportExpenseCategories> {
  return toExpenseCategories(
    await apiClient.get<TransportExpenseCategory[]>(endpoints.vehicleMaintenance.expenseCategories),
  );
}
