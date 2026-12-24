import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { fetchWholeList, type WholeList } from "@/services/shared/inventory";
import { toSupplierQueryParams } from "./suppliers-helper";
import type {
  SupplierInput,
  SupplierQuery,
  SupplierRecord,
  SupplierStatus,
  SupplierUpdateInput,
} from "./suppliers-type";

/** The suppliers API calls (`/suppliers`), reached through `Services.suppliers.*`. There is no
 * delete: a supplier is made inactive. */

const paths = endpoints.inventory.suppliers;

export async function fetchSupplierPage(query: SupplierQuery = {}): Promise<Page<SupplierRecord>> {
  return fetchPage<SupplierRecord>(apiClient, paths.list, { query: toSupplierQueryParams(query) });
}

/** Every supplier by name, for a picker or a filter. */
export async function fetchAllSuppliers(): Promise<WholeList<SupplierRecord>> {
  return fetchWholeList<SupplierRecord>(apiClient, paths.list, "name");
}

export async function createSupplier(input: SupplierInput): Promise<SupplierRecord> {
  const { data } = await apiClient.post<SupplierRecord>(paths.list, input);
  return data;
}

export async function updateSupplier(
  id: string,
  input: SupplierUpdateInput,
): Promise<SupplierRecord> {
  const { data } = await apiClient.patch<SupplierRecord>(paths.detail(id), input);
  return data;
}

export async function setSupplierStatus(
  id: string,
  status: SupplierStatus,
): Promise<SupplierRecord> {
  const { data } = await apiClient.patch<SupplierRecord>(paths.detail(id), { status });
  return data;
}
