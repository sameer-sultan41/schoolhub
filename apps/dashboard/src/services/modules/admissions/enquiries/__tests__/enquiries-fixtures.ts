import type { Page } from "@schoolhub/types";

import type { EnquiryRecord } from "../enquiries-type";

export const ENQUIRY_ID = "7b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e";
/** The older open enquiry a new one duplicates. */
export const DUPLICATE_ENQUIRY_ID = "8c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f";

/** An enquiry as `GET /enquiries` returns it: a new walk-in, its phone stored in E.164. */
export function enquiryRecord(overrides: Partial<EnquiryRecord> = {}): EnquiryRecord {
  return {
    id: ENQUIRY_ID,
    admission_campaign_id: null,
    source: "walk_in",
    enquirer_name: "Sara Khan",
    phone: "+923001234567",
    email: "",
    child_name: "Ali Khan",
    child_dob: null,
    class_id: null,
    message: "",
    status: "new",
    closed_reason: "",
    handled_by: null,
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

export function enquiryPage(items: EnquiryRecord[]): Page<EnquiryRecord> {
  return {
    items,
    pagination: { page: 1, page_size: 25, total_count: items.length, total_pages: 1 },
  };
}
