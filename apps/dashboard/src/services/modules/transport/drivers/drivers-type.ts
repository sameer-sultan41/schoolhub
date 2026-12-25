import type { ApiSchemas } from "@schoolhub/api-client";

/** One staff member's transport record: a driver, conductor or attendant. */
export type DriverRecord = ApiSchemas["Driver"];
export type TransportRole = ApiSchemas["TransportRoleEnum"];
/** The status a transport record and a route share. */
export type TransportActiveStatus = ApiSchemas["TransportActiveStatusEnum"];

/** One page of transport records, narrowed by search and filters. */
export type DriversQuery = {
  page?: number;
  pageSize?: number;
  ordering?: string;
  search?: string;
  status?: TransportActiveStatus;
  transportRole?: TransportRole;
  campusId?: string;
  licenseExpiryLte?: string;
};

/** An edit body. The licence texts are `""` when empty, never null. */
export interface DriverUpdateInput {
  transport_role: TransportRole;
  license_no: string;
  license_type: string;
  license_expiry: string | null;
  verification_date: string | null;
  status: TransportActiveStatus;
}

/** A create body. The staff member is fixed once the record exists. */
export interface DriverCreateInput extends DriverUpdateInput {
  staff_id: string;
}
