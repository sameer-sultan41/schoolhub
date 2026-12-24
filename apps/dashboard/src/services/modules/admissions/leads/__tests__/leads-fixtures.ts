import type { Page } from "@schoolhub/types";

import { CLASS_ID } from "@/test-fixtures/academics";

import type { ConvertedApplication, LeadRecord } from "../leads-type";

export const LEAD_ID = "9d4e5f6a-7b8c-4d9e-8f0a-2b3c4d5e6f7a";
export const APPLICATION_ID = "ae5f6a7b-8c9d-4e0f-9a1b-3c4d5e6f7a8b";

/** A lead as `GET /leads` returns it: contacted, with its class and date of birth, a follow-up
 * far in the future (so not due). */
export function leadRecord(overrides: Partial<LeadRecord> = {}): LeadRecord {
  return {
    id: LEAD_ID,
    enquiry_id: "bf6a7b8c-9d0e-4f1a-8b2c-4d5e6f7a8b9c",
    admission_campaign_id: null,
    guardian_name: "Sara Raza",
    phone: "+923001234567",
    email: "",
    student_name: "Ali Raza",
    student_dob: "2019-04-01",
    class_id: CLASS_ID,
    stage: "contacted",
    lost_reason: "",
    assigned_to: null,
    lead_score: null,
    score_factors: null,
    last_contact_at: null,
    next_follow_up_at: "2099-01-10T09:00:00Z",
    follow_up_reminded_at: null,
    is_follow_up_due: false,
    notes: "",
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

export function leadPage(items: LeadRecord[]): Page<LeadRecord> {
  return {
    items,
    pagination: { page: 1, page_size: 25, total_count: items.length, total_pages: 1 },
  };
}

/** `:convert`'s draft application. */
export function convertedApplication(): ConvertedApplication {
  return {
    id: APPLICATION_ID,
    application_no: "APP-2027-00001",
    admission_campaign_id: "6a1f2e3d-4c5b-4a69-8778-9f0e1d2c3b4a",
    lead_id: LEAD_ID,
    applicant_name: "Ali Raza",
    class_id: CLASS_ID,
    campus_id: null,
    status: "draft",
    submitted_via: "dashboard",
    created_at: "2026-12-11T09:00:00Z",
  };
}
