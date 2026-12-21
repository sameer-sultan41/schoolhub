import type { QueryParams } from "@schoolhub/api-client";

import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import { isoToLocalInput, localInputToIso } from "@/lib/helpers";
import { LEAD_LOST_STAGE, LEAD_OPEN_STAGES, LEAD_SETTABLE_STAGES } from "./leads-constant";
import type { ConvertLeadInput, LeadQuery, LeadRecord, LeadUpdateInput } from "./leads-type";
import type { ConvertLeadValues, LeadStageValues } from "./leads.schema";

/** The leads' pure helpers. */

export function toLeadQueryParams(query: LeadQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    stage: query.stage,
    admission_campaign_id: query.campaignId,
    owner: query.owner,
    next_follow_up_at__lte: query.followUpBy,
  });
}

/** A lead still in the pipeline: its follow-up can fall overdue, and it can be converted. */
export function isLeadOpen(record: Pick<LeadRecord, "stage">): boolean {
  return LEAD_OPEN_STAGES.includes(record.stage ?? "new");
}

/** An open lead whose next follow-up is already past. */
export function isFollowUpOverdue(
  record: Pick<LeadRecord, "stage" | "next_follow_up_at">,
  now: number = Date.now(),
): boolean {
  if (!record.next_follow_up_at || !isLeadOpen(record)) return false;
  return new Date(record.next_follow_up_at).getTime() < now;
}

/** The stage form, prefilled from the lead; a stage the form cannot set starts as `contacted`
 * (only open leads get the form). */
export function leadToStageValues(record: LeadRecord): LeadStageValues {
  const stage = record.stage ?? "new";
  return {
    stage: LEAD_SETTABLE_STAGES.includes(stage) ? stage : "contacted",
    lost_reason: record.lost_reason ?? "",
    next_follow_up_at: isoToLocalInput(record.next_follow_up_at),
  };
}

/** The stage form -> the PATCH body. A reason goes only with `lost`; a cleared follow-up is
 * `null`. With `dirtyFields`, the follow-up goes only when changed, so a stage move does not
 * re-arm the reminder. */
export function buildLeadStageInput(
  values: LeadStageValues,
  dirtyFields?: Readonly<Record<string, unknown>>,
): LeadUpdateInput {
  const input: LeadUpdateInput = { stage: values.stage };
  if (dirtyFields === undefined || dirtyFields.next_follow_up_at === true) {
    input.next_follow_up_at = localInputToIso(values.next_follow_up_at);
  }
  if (values.stage === LEAD_LOST_STAGE) input.lost_reason = values.lost_reason.trim();
  return input;
}

/** The convert form -> `:convert`'s body; the optional ids go only when picked. */
export function buildConvertLeadInput(values: ConvertLeadValues): ConvertLeadInput {
  const input: ConvertLeadInput = { admission_campaign_id: values.admission_campaign_id };
  if (values.campus_id) input.campus_id = values.campus_id;
  if (values.class_id) input.class_id = values.class_id;
  if (values.applicant_dob) input.applicant_dob = values.applicant_dob;
  return input;
}
