import type { Page } from "@schoolhub/types";

import { CLASS_ID } from "@/test-fixtures/academics";

import type { ApplicationDocumentRecord } from "../../application-documents/application-documents-type";
import type { AdmissionDecisionRow } from "../../decisions/decisions-type";
import type { InterviewRow } from "../../interviews/interviews-type";
import type { ApplicationDetailRecord, ApplicationRecord } from "../applications-type";

export const APPLICATION_ID = "ae5f6a7b-8c9d-4e0f-9a1b-3c4d5e6f7a8b";
export const DOCUMENT_ID = "b16a7b8c-9d0e-4f1a-8b2c-4d5e6f7a8b9d";
export const OTHER_APPLICATION_ID = "c27b8c9d-0e1f-4a2b-9c3d-5e6f7a8b9c0e";

/** An application as `GET /applications/{id}` returns it: a complete draft against the
 * `campaignRecord()` form (its one optional field answered). */
export function applicationRecord(overrides: Partial<ApplicationRecord> = {}): ApplicationRecord {
  return {
    id: APPLICATION_ID,
    application_no: "APP-2027-00001",
    admission_campaign_id: "6a1f2e3d-4c5b-4a69-8778-9f0e1d2c3b4a",
    lead_id: "9d4e5f6a-7b8c-4d9e-8f0a-2b3c4d5e6f7a",
    applicant_name: "Ali Raza",
    applicant_dob: "2019-04-01",
    applicant_gender: "male",
    guardian_name: "Sara Raza",
    guardian_phone: "+923001234567",
    guardian_email: "sara@example.com",
    class_id: CLASS_ID,
    campus_id: null,
    form_data: { previous_school: "Little Stars" },
    submitted_via: "dashboard",
    status: "draft",
    submitted_at: null,
    reviewed_by: null,
    review_notes: "",
    created_at: "2026-12-11T09:00:00Z",
    updated_at: "2026-12-11T09:00:00Z",
    ...overrides,
  };
}

/** The detail the page reads: a draft with nothing missing and the actions a draft offers. */
export function applicationDetailRecord(
  overrides: Partial<ApplicationDetailRecord> = {},
): ApplicationDetailRecord {
  return {
    ...applicationRecord(),
    allowed_actions: ["submit", "withdraw", "reissue_token"],
    missing: [],
    submit_requires_override: false,
    ...overrides,
  };
}

export function applicationPage(items: ApplicationRecord[]): Page<ApplicationRecord> {
  return {
    items,
    pagination: { page: 1, page_size: 25, total_count: items.length, total_pages: 1 },
  };
}

/** A birth certificate the desk uploaded, not yet checked. */
export function documentRecord(
  overrides: Partial<ApplicationDocumentRecord> = {},
): ApplicationDocumentRecord {
  return {
    id: DOCUMENT_ID,
    application_id: APPLICATION_ID,
    document_type: "birth_certificate",
    title: "",
    file_id: "d38c9d0e-1f2a-4b3c-8d4e-6f7a8b9c0d1f",
    file_name: "birth-certificate.pdf",
    mime_type: "application/pdf",
    size_bytes: 20480,
    verification_status: "pending",
    verified_by: null,
    verified_at: null,
    rejection_reason: "",
    created_at: "2026-12-11T10:00:00Z",
    updated_at: "2026-12-11T10:00:00Z",
    ...overrides,
  };
}

export function documentPage(items: ApplicationDocumentRecord[]): Page<ApplicationDocumentRecord> {
  return {
    items,
    pagination: { page: 1, page_size: 100, total_count: items.length, total_pages: 1 },
  };
}

export function interviewRecord(overrides: Partial<InterviewRow> = {}): InterviewRow {
  return {
    id: "e49d0e1f-2a3b-4c4d-9e5f-7a8b9c0d1e2a",
    application_id: APPLICATION_ID,
    application_no: "APP-2027-00001",
    applicant_name: "Ali Raza",
    scheduled_at: "2027-01-20T09:00:00Z",
    duration_minutes: 30,
    mode: "in_person",
    location: "Room 4",
    interviewer_id: "f5ae1f2a-3b4c-4d5e-8f6a-8b9c0d1e2f3b",
    interviewer_name: "Mr Khan",
    status: "scheduled",
    score: null,
    recommendation: "hold",
    remarks: "",
    rescheduled_from_id: null,
    allowed_actions: ["record_result", "reschedule", "cancel"],
    created_at: "2026-12-12T09:00:00Z",
    updated_at: "2026-12-12T09:00:00Z",
    ...overrides,
  };
}

export function decisionRecord(
  overrides: Partial<AdmissionDecisionRow> = {},
): AdmissionDecisionRow {
  return {
    id: "06bf2a3b-4c5d-4e6f-9a7b-9c0d1e2f3a4c",
    application_id: APPLICATION_ID,
    application_no: "APP-2027-00001",
    applicant_name: "Ali Raza",
    admission_campaign_id: "6a1f2e3d-4c5b-4a69-8778-9f0e1d2c3b4a",
    class_id: CLASS_ID,
    decision: "accepted",
    status: "pending_approval",
    reason: "Strong interview",
    offer_expires_at: null,
    offer_confirmed_at: null,
    seat_override_reason: "",
    waitlist_position: null,
    created_by: "f5ae1f2a-3b4c-4d5e-8f6a-8b9c0d1e2f3b",
    decided_by: null,
    decided_at: null,
    enrolled_student_id: null,
    enrolled_at: null,
    allowed_actions: ["approve", "return"],
    created_at: "2026-12-13T09:00:00Z",
    updated_at: "2026-12-13T09:00:00Z",
    ...overrides,
  };
}

export function interviewPage(items: InterviewRow[]): Page<InterviewRow> {
  return {
    items,
    pagination: { page: 1, page_size: 100, total_count: items.length, total_pages: 1 },
  };
}

export function decisionPage(items: AdmissionDecisionRow[]): Page<AdmissionDecisionRow> {
  return {
    items,
    pagination: { page: 1, page_size: 100, total_count: items.length, total_pages: 1 },
  };
}
