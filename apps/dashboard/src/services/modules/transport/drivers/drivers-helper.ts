import type { QueryParams } from "@schoolhub/api-client";

import { changedFields, copyMappedFields } from "@/lib/helpers";
import { blankToNull, enumFilter, expiryWarningLimit } from "@/services/shared/transport";
import {
  DRIVERS_QUERY_FIELDS,
  TRANSPORT_ACTIVE_STATUSES,
  TRANSPORT_ROLE_DRIVER,
  TRANSPORT_ROLES,
  TRANSPORT_STATUS_ACTIVE,
} from "./drivers-constant";
import type { DriverFields, DriverRecord, DriversQuery, DriverUpdateInput } from "./drivers-type";
import type { DriverFormValues } from "./drivers.schema";

/** The drivers module's pure helpers. */

/** The list's query string: only the filters given are sent. */
export function toDriversQueryParams(query: DriversQuery): QueryParams {
  const params: Record<string, unknown> = {};
  copyMappedFields(
    query,
    DRIVERS_QUERY_FIELDS,
    (value) => value !== undefined && value !== "",
    params,
  );
  return params as QueryParams;
}

/** The URL's filter values as the query's. "Due" means expired or due soon on `today`, and only an
 * active record's licence can be due (as its badge says) unless a status was picked. */
export function toDriverFilters(
  filters: { status: string; role: string; campus: string; due: string },
  today: string,
) {
  const isDue = filters.due !== "";
  return {
    status:
      enumFilter(TRANSPORT_ACTIVE_STATUSES, filters.status) ??
      (isDue ? TRANSPORT_STATUS_ACTIVE : undefined),
    transportRole: enumFilter(TRANSPORT_ROLES, filters.role),
    campusId: filters.campus || undefined,
    licenseExpiryLte: isDue ? expiryWarningLimit(today) : undefined,
  };
}

/** The form's starting values: the record's, or a new active driver. */
export function driverToFormValues(record?: DriverRecord): DriverFormValues {
  return {
    staff_id: record?.staff_id ?? "",
    transport_role: record?.transport_role ?? TRANSPORT_ROLE_DRIVER,
    license_no: record?.license_no ?? "",
    license_type: record?.license_type ?? "",
    license_expiry: record?.license_expiry ?? "",
    verification_date: record?.verification_date ?? "",
    status: record?.status ?? TRANSPORT_STATUS_ACTIVE,
  };
}

/** The form's fields as the API takes them; a create adds `staff_id`. */
export function buildDriverInput(values: DriverFormValues): DriverFields {
  return {
    transport_role: values.transport_role,
    license_no: values.license_no,
    license_type: values.license_type,
    license_expiry: blankToNull(values.license_expiry),
    verification_date: blankToNull(values.verification_date),
    status: values.status,
  };
}

/** An edit's body: only what differs from `initial`, the values the form was filled from. */
export function buildDriverUpdate(
  values: DriverFormValues,
  initial: DriverFormValues,
): DriverUpdateInput {
  return changedFields(buildDriverInput(values), buildDriverInput(initial));
}
