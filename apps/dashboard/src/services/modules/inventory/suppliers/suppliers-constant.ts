import { FILTER_ALL } from "@/lib/constants";
import type { SupplierStatus, SupplierTag } from "./suppliers-type";

/** The suppliers' constants. Reads live under `INVENTORY_QUERY_MODULE`. */
export const SUPPLIERS_RESOURCE = "suppliers";

/** Every status and tag, keyed so the compiler checks the sets against the generated enums. */
const SUPPLIER_STATUS_SET: Record<SupplierStatus, true> = { active: true, inactive: true };
export const SUPPLIER_STATUSES = Object.keys(SUPPLIER_STATUS_SET) as SupplierStatus[];

const SUPPLIER_TAG_SET: Record<SupplierTag, true> = {
  stationery: true,
  furniture: true,
  electronics: true,
  books: true,
  vehicle_workshop: true,
  maintenance: true,
  other: true,
};
export const SUPPLIER_TAGS = Object.keys(SUPPLIER_TAG_SET) as SupplierTag[];

/** The `Supplier` column lengths. */
export const SUPPLIER_NAME_MAX = 150;
export const SUPPLIER_CONTACT_PERSON_MAX = 100;
export const SUPPLIER_PHONE_MAX = 30;
export const SUPPLIER_EMAIL_MAX = 255;
export const SUPPLIER_TAX_NO_MAX = 50;

/** Column id -> `SupplierViewSet.ordering_fields`. */
export const SUPPLIERS_SORT_FIELD: Readonly<Record<string, string>> = {
  name: "name",
  status: "status",
};
export const SUPPLIERS_SORTABLE_IDS = Object.keys(SUPPLIERS_SORT_FIELD);
/** The API's own default order. */
export const SUPPLIERS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "name", desc: false },
];

/** The table's row-actions column id: hidden for a viewer who can only read. */
export const SUPPLIERS_ACTIONS_COLUMN_ID = "actions";

const STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...SUPPLIER_STATUSES];
const TAG_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...SUPPLIER_TAGS];

/** The list's URL filters (`useDataGridUrlState`). */
export const SUPPLIERS_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) => STATUS_FILTER_VALUES.includes(value),
  },
  tag: { default: FILTER_ALL, isValid: (value: string) => TAG_FILTER_VALUES.includes(value) },
};

/** The form fields a server error may name; any other is the form's own message. */
export const SUPPLIER_ERROR_FIELDS = [
  "name",
  "contact_person",
  "phone",
  "email",
  "address",
  "tax_no",
  "categories",
] as const;
