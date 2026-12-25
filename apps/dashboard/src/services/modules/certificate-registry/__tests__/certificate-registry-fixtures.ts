import {
  DOCUMENT_ID,
  JOB_ID,
  STUDENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import { SESSION_ID } from "@/test-fixtures/academics";
import type { IssuedCertificate } from "../certificate-registry-type";

export const CERTIFICATE_ID = "ce72b3c4-0000-4000-8000-000000000001";
export const DUPLICATE_ID = "ce72b3c4-0000-4000-8000-000000000002";
export const SERIAL = "CHR/2026-27/00042";
export const DUPLICATE_SERIAL = "CHR/2026-27/00043";
/** On the platform's app host, with the 43 characters of a code (`platform_app_url`). */
export const VERIFICATION_URL =
  "https://app.schoolhub.test/verify?code=k3J9xQ7mVb2LrT8wYc5HnE1sUa4GdZ6fPo0iKqR_-Mt";

/** An original with its PDF made and no expiry. It was issued late in the UTC day: 11 December at
 * a school in Karachi. */
export function issuedCertificate(overrides: Partial<IssuedCertificate> = {}): IssuedCertificate {
  return {
    id: CERTIFICATE_ID,
    document_id: DOCUMENT_ID,
    certificate_type: "character_certificate",
    template_code: "character",
    student_id: STUDENT_ID,
    staff_id: null,
    holder_name: "Ayesha Khan",
    academic_session_id: SESSION_ID,
    academic_session_name: "2026-27",
    one_per_session: false,
    serial_number: SERIAL,
    verification_url: VERIFICATION_URL,
    issued_at: "2026-12-10T20:00:00Z",
    approved_by_id: "71a2b3c4-0000-4000-8000-000000000001",
    approved_by_name: "Sana Malik",
    auto_approved: false,
    expires_at: null,
    is_duplicate: false,
    original_certificate_id: null,
    status: "issued",
    revoked_at: null,
    has_pdf: true,
    ...overrides,
  };
}

/** One issued a moment ago, its PDF still to come. */
export function newCertificate(overrides: Partial<IssuedCertificate> = {}): IssuedCertificate {
  return issuedCertificate({ has_pdf: false, issued_at: new Date().toISOString(), ...overrides });
}

/** A render job that made its one PDF. */
export function renderJob(overrides: Partial<BackgroundJobRecord> = {}): BackgroundJobRecord {
  return {
    id: JOB_ID,
    job_type: "certificates.render",
    created_at: new Date().toISOString(),
    started_at: new Date().toISOString(),
    status: "succeeded",
    progress: 100,
    result: { rendered: 1, failed: 0, failures: [], remaining: [] },
    error: null,
    ...overrides,
  };
}

/** One that ended without the PDF of `certificateId`: the job itself still succeeds. */
export function renderJobWithout(
  certificateId: string,
  reason: "render_failed" | "image_unavailable" = "render_failed",
): BackgroundJobRecord {
  return renderJob({
    result: {
      rendered: 0,
      failed: 1,
      failures: [{ certificate_id: certificateId, serial_number: SERIAL, reason }],
      remaining: [],
    },
  });
}
