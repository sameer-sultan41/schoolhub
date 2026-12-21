import type {
  AdmissionCampaignStatus,
  AdmissionDecisionOutcome,
  AdmissionDecisionStatus,
  AdmissionDocumentType,
  DocumentVerificationStatus,
  ApplicationStatus,
  EnquirySource,
  EnquiryStatus,
  FormFieldType,
  InterviewStatus,
  LeadStage,
} from "@/services";

/**
 * Each Admissions enum's message key in the `admissions` namespace, and a status's badge
 * variant. Exhaustive records (L32): a value the generated enum gains fails to compile here
 * until labelled. Every variant is a theme token (`badge.tsx`); `rose` is the hue for a state
 * that is neither won nor lost (waitlisted, a lapsed offer, a returned decision).
 */

export type AdmissionsBadgeVariant =
  "primary" | "secondary" | "info" | "success" | "warning" | "destructive" | "rose" | "outline";

/** One enum's labels and badge variants, as `AdmissionsStatusBadge` takes them. */
export interface StatusStyle<T extends string> {
  labels: Readonly<Record<T, string>>;
  variants: Readonly<Record<T, AdmissionsBadgeVariant>>;
}

export const CAMPAIGN_STATUS_STYLE: StatusStyle<AdmissionCampaignStatus> = {
  labels: {
    draft: "status.campaign.draft",
    open: "status.campaign.open",
    closed: "status.campaign.closed",
    archived: "status.campaign.archived",
  },
  variants: { draft: "secondary", open: "success", closed: "outline", archived: "outline" },
};

export const ENQUIRY_STATUS_STYLE: StatusStyle<EnquiryStatus> = {
  labels: {
    new: "status.enquiry.new",
    contacted: "status.enquiry.contacted",
    converted: "status.enquiry.converted",
    closed: "status.enquiry.closed",
  },
  variants: { new: "info", contacted: "primary", converted: "success", closed: "outline" },
};

export const ENQUIRY_SOURCE_LABEL_KEY: Readonly<Record<EnquirySource, string>> = {
  website: "sources.website",
  walk_in: "sources.walk_in",
  phone: "sources.phone",
  referral: "sources.referral",
  event: "sources.event",
  other: "sources.other",
};

export const LEAD_STAGE_STYLE: StatusStyle<LeadStage> = {
  labels: {
    new: "status.lead.new",
    contacted: "status.lead.contacted",
    engaged: "status.lead.engaged",
    application_started: "status.lead.application_started",
    converted: "status.lead.converted",
    lost: "status.lead.lost",
  },
  variants: {
    new: "info",
    contacted: "primary",
    engaged: "warning",
    application_started: "primary",
    converted: "success",
    lost: "destructive",
  },
};

export const APPLICATION_STATUS_STYLE: StatusStyle<ApplicationStatus> = {
  labels: {
    draft: "status.application.draft",
    submitted: "status.application.submitted",
    under_review: "status.application.under_review",
    documents_pending: "status.application.documents_pending",
    interview_scheduled: "status.application.interview_scheduled",
    decision_pending: "status.application.decision_pending",
    accepted: "status.application.accepted",
    rejected: "status.application.rejected",
    waitlisted: "status.application.waitlisted",
    withdrawn: "status.application.withdrawn",
    enrolled: "status.application.enrolled",
    offer_lapsed: "status.application.offer_lapsed",
  },
  variants: {
    draft: "secondary",
    submitted: "info",
    under_review: "primary",
    documents_pending: "warning",
    interview_scheduled: "primary",
    decision_pending: "warning",
    accepted: "success",
    rejected: "destructive",
    waitlisted: "rose",
    withdrawn: "outline",
    enrolled: "success",
    offer_lapsed: "rose",
  },
};

export const INTERVIEW_STATUS_STYLE: StatusStyle<InterviewStatus> = {
  labels: {
    scheduled: "status.interview.scheduled",
    completed: "status.interview.completed",
    no_show: "status.interview.no_show",
    canceled: "status.interview.canceled",
    rescheduled: "status.interview.rescheduled",
  },
  variants: {
    scheduled: "info",
    completed: "success",
    no_show: "warning",
    canceled: "outline",
    rescheduled: "secondary",
  },
};

export const DECISION_STATUS_STYLE: StatusStyle<AdmissionDecisionStatus> = {
  labels: {
    pending_approval: "status.decision.pending_approval",
    approved: "status.decision.approved",
    returned: "status.decision.returned",
    superseded: "status.decision.superseded",
  },
  variants: {
    pending_approval: "warning",
    approved: "success",
    returned: "rose",
    superseded: "outline",
  },
};

export const DOCUMENT_TYPE_LABEL_KEY: Readonly<Record<AdmissionDocumentType, string>> = {
  birth_certificate: "documentTypes.birth_certificate",
  photo: "documentTypes.photo",
  transfer_certificate: "documentTypes.transfer_certificate",
  report_card: "documentTypes.report_card",
  id_document: "documentTypes.id_document",
  guardian_id: "documentTypes.guardian_id",
  other: "documentTypes.other",
};

export const FORM_FIELD_TYPE_LABEL_KEY: Readonly<Record<FormFieldType, string>> = {
  text: "fieldTypes.text",
  textarea: "fieldTypes.textarea",
  date: "fieldTypes.date",
  number: "fieldTypes.number",
  select: "fieldTypes.select",
  boolean: "fieldTypes.boolean",
};

export const DOCUMENT_VERIFICATION_STYLE: StatusStyle<DocumentVerificationStatus> = {
  labels: {
    pending: "status.document.pending",
    verified: "status.document.verified",
    rejected: "status.document.rejected",
  },
  variants: { pending: "warning", verified: "success", rejected: "destructive" },
};

export const DECISION_OUTCOME_LABEL_KEY: Readonly<Record<AdmissionDecisionOutcome, string>> = {
  accepted: "decisionOutcomes.accepted",
  rejected: "decisionOutcomes.rejected",
  waitlisted: "decisionOutcomes.waitlisted",
};
