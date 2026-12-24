import type { QueryParams } from "@schoolhub/api-client";

import { changedFields, toInventoryQueryParams } from "@/services/shared/inventory";
import { SUPPLIER_TAGS } from "./suppliers-constant";
import type { SupplierFormValues } from "./suppliers.schema";
import type {
  SupplierInput,
  SupplierQuery,
  SupplierRecord,
  SupplierUpdateInput,
} from "./suppliers-type";

/** The suppliers' pure helpers: plain data in, plain data out. */

export function toSupplierQueryParams(query: SupplierQuery): QueryParams {
  return toInventoryQueryParams(query, { status: query.status, tag: query.tag });
}

export function defaultSupplierFormValues(): SupplierFormValues {
  return {
    name: "",
    contact_person: "",
    phone: "",
    email: "",
    address: "",
    tax_no: "",
    categories: [],
  };
}

export function recordToSupplierFormValues(record: SupplierRecord): SupplierFormValues {
  return {
    name: record.name,
    contact_person: record.contact_person ?? "",
    phone: record.phone ?? "",
    email: record.email ?? "",
    address: record.address ?? "",
    tax_no: record.tax_no ?? "",
    categories: record.categories ?? [],
  };
}

/** Form values -> the create body, the tags in one order so that picking order is no change. */
export function buildSupplierInput(values: SupplierFormValues): SupplierInput {
  return {
    name: values.name.trim(),
    contact_person: values.contact_person.trim(),
    phone: values.phone.trim(),
    email: values.email.trim(),
    address: values.address.trim(),
    tax_no: values.tax_no.trim(),
    categories: SUPPLIER_TAGS.filter((tag) => values.categories.includes(tag)),
  };
}

/** An edit's PATCH body: only the fields that differ from `record`. */
export function buildSupplierUpdateInput(
  values: SupplierFormValues,
  record: SupplierRecord,
): SupplierUpdateInput {
  return changedFields(
    buildSupplierInput(values),
    buildSupplierInput(recordToSupplierFormValues(record)),
  );
}
