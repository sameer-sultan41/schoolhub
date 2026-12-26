import { collectNumberedPages, fetchPage, MAX_PAGE_SIZE } from "@schoolhub/api-client";
import type { ApiSchemas } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { TRANSPORT_OPTIONS_MAX_PAGES } from "@/services/shared/transport";
import { VEHICLE_STATUS_ACTIVE } from "./vehicles-constant";
import { toVehiclesQueryParams } from "./vehicles-helper";
import type {
  VehicleDocument,
  VehicleInput,
  VehicleRecord,
  VehiclesQuery,
  VehicleUpdateInput,
} from "./vehicles-type";

/** The fleet's API calls (`/vehicles`), reached through `Services.vehicles.*`. A campus-scoped
 * manager's write to a vehicle shared by every campus is a 403. */

export async function fetchVehiclePage(query: VehiclesQuery): Promise<Page<VehicleRecord>> {
  return fetchPage<VehicleRecord>(apiClient, endpoints.vehicles.list, {
    query: toVehiclesQueryParams(query),
  });
}

/** Every active vehicle: the only ones a route may be given. */
export async function fetchActiveVehicles(): Promise<VehicleRecord[]> {
  return collectNumberedPages<VehicleRecord>(apiClient, endpoints.vehicles.list, {
    query: toVehiclesQueryParams({ status: VEHICLE_STATUS_ACTIVE, pageSize: MAX_PAGE_SIZE }),
    maxPages: TRANSPORT_OPTIONS_MAX_PAGES,
  });
}

/** Every vehicle, retired ones too: a filter over past work still names them. */
export async function fetchAllVehicles(): Promise<VehicleRecord[]> {
  return collectNumberedPages<VehicleRecord>(apiClient, endpoints.vehicles.list, {
    query: toVehiclesQueryParams({ pageSize: MAX_PAGE_SIZE }),
    maxPages: TRANSPORT_OPTIONS_MAX_PAGES,
  });
}

export async function createVehicle(input: VehicleInput): Promise<VehicleRecord> {
  const { data } = await apiClient.post<VehicleRecord>(endpoints.vehicles.list, input);
  return data;
}

export async function updateVehicle(id: string, input: VehicleUpdateInput): Promise<VehicleRecord> {
  const { data } = await apiClient.patch<VehicleRecord>(endpoints.vehicles.detail(id), input);
  return data;
}

/** Takes the vehicle out of the fleet for good; its history stays. */
export async function retireVehicle(id: string): Promise<VehicleRecord> {
  const { data } = await apiClient.post<VehicleRecord>(endpoints.vehicles.retire(id));
  return data;
}

/** A short-lived signed link to one of the vehicle's documents. */
export async function fetchVehicleDocumentUrl(
  id: string,
  document: VehicleDocument,
): Promise<string> {
  const path =
    document === "registration"
      ? endpoints.vehicles.registrationFile(id)
      : endpoints.vehicles.insuranceFile(id);
  const { data } = await apiClient.get<ApiSchemas["AttachmentDownload"]>(path);
  return data.download_url;
}
