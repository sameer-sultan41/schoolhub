import type { Page } from "@schoolhub/types";

import { SESSION_ID } from "@/test-fixtures/academics";

import type { AdmissionCampaignRecord } from "../campaigns-type";

export const CAMPAIGN_ID = "6a1f2e3d-4c5b-4a69-8778-9f0e1d2c3b4a";

/** A campaign as `GET /admission-campaigns` returns it: a draft, school-wide, one form field,
 * in the current session. */
export function campaignRecord(
  overrides: Partial<AdmissionCampaignRecord> = {},
): AdmissionCampaignRecord {
  return {
    id: CAMPAIGN_ID,
    name: "Admissions 2027",
    academic_session_id: SESSION_ID,
    campus_id: null,
    target_class_ids: [],
    start_date: "2027-01-01",
    end_date: "2027-03-31",
    seats_target: 40,
    seats_filled: 12,
    application_fee: null,
    form_schema: {
      fields: [{ key: "previous_school", label: "Previous school", type: "text", required: false }],
    },
    required_documents: ["birth_certificate"],
    status: "draft",
    is_published_on_website: false,
    description: "",
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

export function campaignPage(items: AdmissionCampaignRecord[]): Page<AdmissionCampaignRecord> {
  return {
    items,
    pagination: { page: 1, page_size: 10, total_count: items.length, total_pages: 1 },
  };
}
