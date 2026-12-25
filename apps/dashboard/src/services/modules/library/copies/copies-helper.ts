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

/** An edit's body: the campus and the status only when changed. The API checks both again on
 * every send, and a loan may have changed the status since the form opened. */
export function buildCopyUpdate(
  values: CopyFormValues,
  record: BookCopyRecord,
): BookCopyUpdateInput {
  const update: BookCopyUpdateInput = {
    ...sharedFields(values),
    accession_no: values.accession_no.trim(),
  };
  const before = recordToCopyFormValues(record);
  if (values.campus_id !== before.campus_id) update.campus_id = values.campus_id || null;
  if (values.status !== before.status) update.status = parseCopyStatus(values.status);
  return update;
}
