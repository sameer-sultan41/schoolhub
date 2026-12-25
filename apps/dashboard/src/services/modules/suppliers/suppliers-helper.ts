import type { SupplierRecord } from "./suppliers-type";

/** The suppliers module's pure helpers. */

export const supplierToOption = ({ id, name }: SupplierRecord) => ({ id, name });
