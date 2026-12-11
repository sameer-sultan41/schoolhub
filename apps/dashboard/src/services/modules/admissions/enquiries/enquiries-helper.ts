import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import { DEFAULT_ENQUIRY_SOURCE, ENQUIRY_OPEN_STATUSES } from "./enquiries-constant";
import type { EnquiryInput, EnquiryQuery, EnquiryRecord } from "./enquiries-type";
import type { EnquiryCaptureValues } from "./enquiries.schema";

/** The enquiries' pure helpers. */

export function toEnquiryQueryParams(query: EnquiryQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    status: query.status,
    source: query.source,
    admission_campaign_id: query.campaignId,
    handled_by: query.handledBy,
  });
}

/** An enquiry can still be worked (converted, merged, closed) only while new or contacted. */
export function isEnquiryOpen(record: Pick<EnquiryRecord, "status">): boolean {
  return ENQUIRY_OPEN_STATUSES.includes(record.status ?? "new");
}

export function defaultEnquiryCaptureValues(): EnquiryCaptureValues {
  return {
    enquirer_name: "",
    phone: "",
    email: "",
    child_name: "",
    class_id: "",
    source: DEFAULT_ENQUIRY_SOURCE,
    message: "",
  };
}

/** The capture form -> the create body; blank optional fields are left out. */
export function buildEnquiryInput(values: EnquiryCaptureValues): EnquiryInput {
  const input: EnquiryInput = {
    enquirer_name: values.enquirer_name.trim(),
    phone: values.phone.trim(),
    source: values.source,
  };
  if (values.email.trim()) input.email = values.email.trim();
  if (values.child_name.trim()) input.child_name = values.child_name.trim();
  if (values.class_id) input.class_id = values.class_id;
  if (values.message.trim()) input.message = values.message.trim();
  return input;
}
