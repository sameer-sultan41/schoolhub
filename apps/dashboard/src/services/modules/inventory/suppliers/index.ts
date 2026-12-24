import {
  createSupplier,
  fetchSupplierPage,
  setSupplierStatus,
  updateSupplier,
} from "./suppliers-service";

export const SuppliersService = {
  fetchSupplierPage,
  createSupplier,
  updateSupplier,
  setSupplierStatus,
};
export type {
  SupplierInput,
  SupplierQuery,
  SupplierRecord,
  SupplierStatus,
  SupplierTag,
  SupplierUpdateInput,
} from "./suppliers-type";
