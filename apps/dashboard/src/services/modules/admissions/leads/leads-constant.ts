import type { LeadStage } from "./leads-type";

/** The leads' constants. Reads live under `ADMISSIONS_QUERY_MODULE`. */
export const LEADS_RESOURCE = "leads";

/** Every stage in pipeline order, keyed so the compiler checks the set against the enum. */
const LEAD_STAGE_SET: Record<LeadStage, true> = {
  new: true,
  contacted: true,
  engaged: true,
  application_started: true,
  converted: true,
  lost: true,
};
export const LEAD_STAGES = Object.keys(LEAD_STAGE_SET) as LeadStage[];
