import type { MyCertificate, MyCertificateOption } from "@/services";
import { AYESHA_ID } from "@/test-fixtures/portal";

export const REQUEST_ID = "c1000000-0000-4000-8000-000000000001";
export const ISSUED_ID = "c1000000-0000-4000-8000-000000000002";
export const BONAFIDE_ID = "c2000000-0000-4000-8000-000000000001";
export const CHARACTER_ID = "c2000000-0000-4000-8000-000000000002";

/** A request the office has not looked at yet. */
export function myCertificate(overrides: Partial<MyCertificate> = {}): MyCertificate {
  return {
    id: REQUEST_ID,
    template_id: BONAFIDE_ID,
    template_name: "Bonafide certificate",
    category: "bonafide",
    student_id: AYESHA_ID,
    student_name: "Ayesha Khan",
    purpose: "Bank account",
    status: "draft",
    rejection_reason: "",
    cancel_reason: "",
    can_download: false,
    is_revoked: false,
    issued_on: null,
    created_at: "2026-12-10T09:00:00Z",
    updated_at: "2026-12-10T09:00:00Z",
    ...overrides,
  };
}

/** One the school issued, with its PDF stored. */
export function issuedToMe(overrides: Partial<MyCertificate> = {}): MyCertificate {
  return myCertificate({
    id: ISSUED_ID,
    template_id: CHARACTER_ID,
    template_name: "Character certificate",
    category: "character_certificate",
    status: "issued",
    purpose: "",
    can_download: true,
    issued_on: "2026-12-12",
    ...overrides,
  });
}

/** A certificate with one field that must be filled in and one that may be. */
export function certificateOption(
  overrides: Partial<MyCertificateOption> = {},
): MyCertificateOption {
  return {
    id: BONAFIDE_ID,
    name: "Bonafide certificate",
    category: "bonafide",
    locale: "",
    fields_to_fill: [
      { key: "manual.address", label: "Home address", required: true },
      { key: "manual.passport", label: "Passport number", required: false },
    ],
    purpose_required: false,
    ...overrides,
  };
}
