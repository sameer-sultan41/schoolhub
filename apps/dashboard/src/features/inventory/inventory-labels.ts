import type { SupplierStatus, SupplierTag } from "@/services";

/** The inventory enums' message keys (under `inventory`) and badge variants. */

export const SUPPLIER_STATUS_LABEL_KEY: Readonly<Record<SupplierStatus, string>> = {
  active: "status.supplier.active",
  inactive: "status.supplier.inactive",
};

export const SUPPLIER_STATUS_VARIANT: Readonly<Record<SupplierStatus, "success" | "secondary">> = {
  active: "success",
  inactive: "secondary",
};

export const SUPPLIER_TAG_LABEL_KEY: Readonly<Record<SupplierTag, string>> = {
  stationery: "supplierTag.stationery",
  furniture: "supplierTag.furniture",
  electronics: "supplierTag.electronics",
  books: "supplierTag.books",
  vehicle_workshop: "supplierTag.vehicle_workshop",
  maintenance: "supplierTag.maintenance",
  other: "supplierTag.other",
};
