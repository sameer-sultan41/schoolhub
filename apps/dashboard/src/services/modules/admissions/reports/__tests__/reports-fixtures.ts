import type { AdmissionReportRowOf } from "../reports-type";

/** One row of each admissions report, as the API serialises it. */

export const CAMPAIGN_ID = "c0c0c0c0-0000-4000-8000-000000000001";
export const APPLICATION_ID = "a9911ca7-0000-4000-8000-000000000001";
export const OWNER_ID = "0e0e0e0e-0000-4000-8000-000000000001";
export const INTERVIEWER_ID = "1e1e1e1e-0000-4000-8000-000000000001";

export const FUNNEL_ROW: AdmissionReportRowOf<"funnel"> = {
  stage: "interviewed",
  count: 42,
  conversion_rate: "62.50",
  overall_rate: "21.00",
};

export const CAMPAIGN_PERFORMANCE_ROW: AdmissionReportRowOf<"campaign-performance"> = {
  campaign_id: CAMPAIGN_ID,
  campaign_name: "Spring intake 2027",
  academic_session: "2027-28",
  campus: "North campus",
  status: "open",
  enquiries: 120,
  leads: 80,
  applications: 64,
  interviewed: 40,
  accepted: 30,
  enrolled: 24,
  conversion_rate: "20.00",
  seats_target: 30,
  seats_filled: 24,
  seat_fill_rate: "80.00",
};

export const LEAD_PIPELINE_ROW: AdmissionReportRowOf<"lead-pipeline"> = {
  owner_id: OWNER_ID,
  owner_name: "Sana Malik",
  stage: "engaged",
  leads: 17,
  overdue_follow_ups: 3,
};

export const APPLICATION_REGISTER_ROW: AdmissionReportRowOf<"application-register"> = {
  application_id: APPLICATION_ID,
  application_no: "APP-2027-0007",
  applicant_name: "Ali Raza",
  guardian_name: "Imran Raza",
  guardian_phone: "+923001234567",
  campaign_name: "Spring intake 2027",
  class_name: "Grade 5",
  campus: "North campus",
  status: "under_review",
  submitted_at: "2027-01-10T09:30:00Z",
  documents_verified: 2,
  documents_pending: 1,
  documents_rejected: 0,
  interview_status: "",
  interview_score: null,
  decision: "",
  decision_status: "",
  offer_expires_at: null,
};

export const INTERVIEW_OUTCOME_ROW: AdmissionReportRowOf<"interview-outcomes"> = {
  date: "2027-01-15",
  interviewer_id: INTERVIEWER_ID,
  interviewer_name: "Hina Shah",
  scheduled: 6,
  completed: 4,
  no_show: 1,
  canceled: 1,
  recommended: 3,
  average_score: "7.50",
};

export const WAITLIST_ROW: AdmissionReportRowOf<"waitlist"> = {
  campaign_name: "Spring intake 2027",
  class_name: "Grade 5",
  waitlist_position: 2,
  application_no: "APP-2027-0011",
  applicant_name: "Zara Ahmed",
  waitlisted_at: "2027-01-20T11:00:00Z",
  offers_lapsed_in_class: 1,
  last_lapsed_offer_expired_at: "2027-01-25T00:00:00Z",
};
