import type { SupplierRecord } from "./suppliers-type";

/** The suppliers module's constants. */

export const SUPPLIERS_QUERY_MODULE = "suppliers";
export const ACTIVE_SUPPLIERS_RESOURCE = "active";

export const SUPPLIER_STATUS_ACTIVE: NonNullable<SupplierRecord["status"]> = "active";
/** Pages read for a select, 100 rows each. */
export const SUPPLIERS_OPTIONS_MAX_PAGES = 10;
