/** The type re-exports of the admissions domains, behind `@/services` (through `./types`). */

export type { AdmissionsListQuery } from "./shared/admissions";
export type { FormFieldType, FormSchema, FormSchemaField } from "./shared/admissions-form";
export type {
  AdmissionCampaignInput,
  AdmissionCampaignQuery,
  AdmissionCampaignRecord,
  AdmissionCampaignStatus,
  AdmissionCampaignUpdateInput,
  CloneCampaignInput,
} from "./modules/admissions/campaigns";
export type {
  ConvertEnquiryInput,
  EnquiryInput,
  EnquiryQuery,
  EnquiryRecord,
  EnquirySource,
  EnquiryStatus,
  EnquiryUpdateInput,
  MergeEnquiryInput,
} from "./modules/admissions/enquiries";
export type {
  ConvertedApplication,
  ConvertLeadInput,
  LeadInput,
  LeadQuery,
  LeadRecord,
  LeadStage,
  LeadUpdateInput,
} from "./modules/admissions/leads";
export type {
  ApplicationChannel,
  ApplicationDetailRecord,
  ApplicationInput,
  ApplicationQuery,
  ApplicationRecord,
  ApplicationStatus,
  ApplicationUpdateInput,
  IssuedToken,
  ReviewApplicationInput,
  SubmitApplicationInput,
  SubmittedApplication,
  WithdrawApplicationInput,
} from "./modules/admissions/applications";
export type {
  AdmissionDocumentType,
  ApplicationDocumentQuery,
  ApplicationDocumentRecord,
  AttachDocumentInput,
  DocumentDownload,
  DocumentVerificationStatus,
  RejectDocumentInput,
} from "./modules/admissions/application-documents";
export type {
  InterviewMode,
  InterviewQuery,
  InterviewRecommendation,
  InterviewRecord,
  InterviewRow,
  InterviewStatus,
  RecordInterviewResultInput,
  RescheduleInterviewInput,
  ScheduleInterviewInput,
} from "./modules/admissions/interviews";
export type {
  AdmissionDecisionOutcome,
  AdmissionDecisionQuery,
  AdmissionDecisionRecord,
  AdmissionDecisionRow,
  AdmissionDecisionStatus,
  ApproveDecisionInput,
  DraftDecisionInput,
  EnrollApplicantInput,
  GuardianCandidate,
  ReturnDecisionInput,
} from "./modules/admissions/decisions";
export type {
  AdmissionReportFormValues,
  AdmissionReportKind,
  AdmissionReportKindFields,
  AdmissionReportQuery,
  AdmissionReportRowOf,
  AdmissionReportRun,
} from "./modules/admissions/reports";
