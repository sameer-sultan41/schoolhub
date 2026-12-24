import type { AdmissionReportKind } from "@/services";

/**
 * The admissions reports' labels as message keys in the `admissions` namespace. Exhaustive
 * records (L32): a kind the reports gain fails to compile here until it is labelled.
 */

export const REPORT_KIND_LABEL_KEY: Record<AdmissionReportKind, string> = {
  funnel: "reports.kinds.funnel",
  "campaign-performance": "reports.kinds.campaign-performance",
  "lead-pipeline": "reports.kinds.lead-pipeline",
  "application-register": "reports.kinds.application-register",
  "interview-outcomes": "reports.kinds.interview-outcomes",
  waitlist: "reports.kinds.waitlist",
};

/** The funnel's stages, in the server's order (`FunnelRow.stage` is a plain string). */
export const FUNNEL_STAGE_LABEL_KEY: Readonly<Record<string, string>> = {
  enquiry: "reports.funnelStages.enquiry",
  lead: "reports.funnelStages.lead",
  application: "reports.funnelStages.application",
  interviewed: "reports.funnelStages.interviewed",
  accepted: "reports.funnelStages.accepted",
  enrolled: "reports.funnelStages.enrolled",
};
