import type { EnquirySource, EnquiryStatus } from "./enquiries-type";

/** The enquiries' constants. Reads live under `ADMISSIONS_QUERY_MODULE`. */
export const ENQUIRIES_RESOURCE = "enquiries";

/** Every status and source, keyed so the compiler checks each set against its generated enum. */
const ENQUIRY_STATUS_SET: Record<EnquiryStatus, true> = {
  new: true,
  contacted: true,
  converted: true,
  closed: true,
};
export const ENQUIRY_STATUSES = Object.keys(ENQUIRY_STATUS_SET) as EnquiryStatus[];

const ENQUIRY_SOURCE_SET: Record<EnquirySource, true> = {
  website: true,
  walk_in: true,
  phone: true,
  referral: true,
  event: true,
  other: true,
};
export const ENQUIRY_SOURCES = Object.keys(ENQUIRY_SOURCE_SET) as EnquirySource[];
