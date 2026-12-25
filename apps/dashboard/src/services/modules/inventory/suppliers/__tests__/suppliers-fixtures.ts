import type { Page } from "@schoolhub/types";

import type { SupplierRecord } from "../suppliers-type";

export const SUPPLIER_ID = "3f0c1b2a-5d4e-4f60-8a71-9b2c3d4e5f60";

/** The API's refusal of a name in use (`suppliers/viewset.py`). */
export const DUPLICATE_SUPPLIER_MESSAGE = "A supplier with this name already exists.";

/** A supplier as `GET /suppliers` returns it. */
export function supplierRecord(overrides: Partial<SupplierRecord> = {}): SupplierRecord {
  return {
    id: SUPPLIER_ID,
    name: "Paper World",
    contact_person: "Hina Malik",
    phone: "+923001234567",
    email: "sales@paperworld.example",
    address: "12 Mall Road",
    tax_no: "1234567-8",
    categories: ["stationery"],
    status: "active",
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

export function supplierPage(items: SupplierRecord[]): Page<SupplierRecord> {
  return {
    items,
    pagination: { page: 1, page_size: 10, total_count: items.length, total_pages: 1 },
  };
}
