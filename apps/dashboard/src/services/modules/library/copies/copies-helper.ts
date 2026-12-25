import { changedFields } from "@/lib/helpers";
import {
  COPY_CONDITIONS,
  COPY_STATUSES,
  DEFAULT_COPY_CONDITION,
  DEFAULT_COPY_STATUS,
} from "./copies-constant";
import type { CopyFormValues } from "./copies.schema";
import type {
  BookCopyInput,
  BookCopyRecord,
  BookCopyStatus,
  BookCopyUpdateInput,
} from "./copies-type";

/** The book copies' pure helpers: plain data in, plain data out. */

/** A status from the URL, or `undefined` for one the API does not know. */
export function parseCopyStatus(value: string | null): BookCopyStatus | undefined {
  return COPY_STATUSES.find((status) => status === value);
}

export function defaultCopyFormValues(): CopyFormValues {
  return {
    accession_no: "",
    barcode: "",
    campus_id: "",
    shelf_location: "",
    purchase_date: "",
    purchase_price: "",
    condition: DEFAULT_COPY_CONDITION,
    status: DEFAULT_COPY_STATUS,
  };
}

export function recordToCopyFormValues(record: BookCopyRecord): CopyFormValues {
  return {
    accession_no: record.accession_no ?? "",
    barcode: record.barcode ?? "",
    campus_id: record.campus_id ?? "",
    shelf_location: record.shelf_location ?? "",
    purchase_date: record.purchase_date ?? "",
    purchase_price: record.purchase_price ?? "",
    condition: record.condition ?? DEFAULT_COPY_CONDITION,
    status: record.status ?? DEFAULT_COPY_STATUS,
  };
}

/** What a create and an edit both send. The price stays the string that was typed. */
function sharedFields(values: CopyFormValues) {
  return {
    barcode: values.barcode.trim(),
    shelf_location: values.shelf_location.trim(),
    purchase_date: values.purchase_date || null,
    purchase_price: values.purchase_price.trim() || null,
    condition: COPY_CONDITIONS.find((condition) => condition === values.condition),
  };
}

/** A new copy's body. A blank accession number is left out, so the API allocates the next one. */
export function buildCopyInput(values: CopyFormValues, bookTitleId: string): BookCopyInput {
  const accessionNo = values.accession_no.trim();
  return {
    book_title_id: bookTitleId,
    ...sharedFields(values),
    ...(accessionNo ? { accession_no: accessionNo } : {}),
    campus_id: values.campus_id || null,
    status: parseCopyStatus(values.status),
  };
}

/** Everything an edit may send. */
function editFields(values: CopyFormValues) {
  return {
    ...sharedFields(values),
    accession_no: values.accession_no.trim(),
    campus_id: values.campus_id || null,
    status: parseCopyStatus(values.status),
  };
}

/** "1250.5" and "1250.50" are one price; a blank one equals only another blank. */
function isSamePrice(a: string | null, b: string | null): boolean {
  return a === b || (a !== null && b !== null && Number(a) === Number(b));
}

/** An edit's body: only what differs from `record`, the copy the form opened with. A loan may have
 * changed the status since, and the API checks a sent status or campus again. */
export function buildCopyUpdate(
  values: CopyFormValues,
  record: BookCopyRecord,
): BookCopyUpdateInput {
  const before = editFields(recordToCopyFormValues(record));
  const next = editFields(values);
  if (isSamePrice(next.purchase_price, before.purchase_price)) {
    next.purchase_price = before.purchase_price;
  }
  return changedFields(next, before);
}
