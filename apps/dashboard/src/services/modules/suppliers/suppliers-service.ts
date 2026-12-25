import { collectNumberedPages, MAX_PAGE_SIZE } from "@schoolhub/api-client";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { SUPPLIER_STATUS_ACTIVE, SUPPLIERS_OPTIONS_MAX_PAGES } from "./suppliers-constant";
import type { SupplierRecord } from "./suppliers-type";

/** The suppliers' API calls (`/suppliers`, `inventory.supplier.view`), reached through
 * `Services.suppliers.*`. */

/** Every active supplier. A 403 `module_disabled` means the school has inventory off. */
export async function fetchActiveSuppliers(): Promise<SupplierRecord[]> {
  return collectNumberedPages<SupplierRecord>(apiClient, endpoints.suppliers.list, {
    query: { status: SUPPLIER_STATUS_ACTIVE, page_size: MAX_PAGE_SIZE },
    maxPages: SUPPLIERS_OPTIONS_MAX_PAGES,
  });
}
