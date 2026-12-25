import type { QueryParams } from "@schoolhub/api-client";

import { copyMappedFields } from "@/lib/helpers";
import { blankToNull, enumFilter, expiryWarningLimit } from "@/services/shared/transport";
import {
  DEFAULT_VEHICLE_OWNERSHIP,
  DEFAULT_VEHICLE_TYPE,
  VEHICLE_STATUSES,
  VEHICLE_TYPES,
  VEHICLES_QUERY_FIELDS,
} from "./vehicles-constant";
import type { VehicleInput, VehicleRecord, VehiclesQuery } from "./vehicles-type";
import type { VehicleFormValues } from "./vehicles.schema";

/** The vehicles module's pure helpers. */

/** The list's query string: only the filters given are sent. */
export function toVehiclesQueryParams(query: VehiclesQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    VEHICLES_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

/** The URL's filter values as the query's. "Due" means expired or due soon on `today`. */
export function toVehicleFilters(
  filters: { status: string; type: string; campus: string; due: string },
  today: string,
) {
  const limit = expiryWarningLimit(today);
  return {
    status: enumFilter(VEHICLE_STATUSES, filters.status),
    vehicleType: enumFilter(VEHICLE_TYPES, filters.type),
    campusId: filters.campus || undefined,
    insuranceExpiryLte: filters.due === "insurance" ? limit : undefined,
    fitnessExpiryLte: filters.due === "fitness" ? limit : undefined,
  };
}

/** The form's starting values: the record's, or a new shared bus. */
export function vehicleToFormValues(record?: VehicleRecord): VehicleFormValues {
  return {
    registration_no: record?.registration_no ?? "",
    vehicle_type: record?.vehicle_type ?? DEFAULT_VEHICLE_TYPE,
    make_model: record?.make_model ?? "",
    capacity: record ? String(record.capacity) : "",
    campus_id: record?.campus_id ?? "",
    ownership: record?.ownership ?? DEFAULT_VEHICLE_OWNERSHIP,
    insurance_expiry: record?.insurance_expiry ?? "",
    fitness_expiry: record?.fitness_expiry ?? "",
    registration_file_id: record?.registration_file_id ?? "",
    insurance_file_id: record?.insurance_file_id ?? "",
  };
}

/** The body for create and edit. A document is sent only when it changed. */
export function buildVehicleInput(values: VehicleFormValues, record?: VehicleRecord): VehicleInput {
  const registrationFile = blankToNull(values.registration_file_id);
  const insuranceFile = blankToNull(values.insurance_file_id);
  return {
    registration_no: values.registration_no,
    vehicle_type: values.vehicle_type,
    make_model: values.make_model,
    capacity: Number(values.capacity),
    campus_id: blankToNull(values.campus_id),
    ownership: values.ownership,
    insurance_expiry: blankToNull(values.insurance_expiry),
    fitness_expiry: blankToNull(values.fitness_expiry),
    ...(registrationFile === (record?.registration_file_id ?? null)
      ? {}
      : { registration_file_id: registrationFile }),
    ...(insuranceFile === (record?.insurance_file_id ?? null)
      ? {}
      : { insurance_file_id: insuranceFile }),
  };
}
