import type { StaffDocumentRecord, StaffQualificationRecord } from "@/services";

export const STAFF_ID = "b1111111-aaaa-4bbb-8ccc-000000000001";

export function staffDocument(overrides: Partial<StaffDocumentRecord> = {}): StaffDocumentRecord {
  return {
    id: "doc-1",
    staff_id: STAFF_ID,
    file_id: "file-1",
    document_type: "contract",
    title: "Contract 2026",
    notes: null,
    verification_status: "pending",
    verified_by: null,
    verified_at: null,
    expires_at: "2027-08-01",
    created_at: "2026-08-01T00:00:00Z",
    updated_at: "2026-08-01T00:00:00Z",
    ...overrides,
  };
}

export function staffQualification(
  overrides: Partial<StaffQualificationRecord> = {},
): StaffQualificationRecord {
  return {
    id: "qual-1",
    staff_id: STAFF_ID,
    qualification_type: "degree",
    title: "B.Ed",
    institution: "University of Karachi",
    field_of_study: "Education",
    year_awarded: 2015,
    grade: "A",
    document_file_id: "file-2",
    verification_status: "pending",
    verified_by: null,
    verified_at: null,
    created_at: "2026-08-01T00:00:00Z",
    updated_at: "2026-08-02T00:00:00Z",
    ...overrides,
  };
}
