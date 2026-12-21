import { z } from "zod";

import { Regex } from "@/lib/regex";
import { LEAD_LOST_REASON_MAX, LEAD_LOST_STAGE, LEAD_SETTABLE_STAGES } from "./leads-constant";

/** The lead forms' messages, passed in translated. */
export type LeadFormMessages = Record<"required" | "tooLong" | "lostReasonRequired", string>;

export const LEAD_FORM_MESSAGE_KEYS: LeadFormMessages = {
  required: "required",
  tooLong: "tooLong",
  lostReasonRequired: "lostReasonRequired",
};

/** Moving a lead along the pipeline. `lost` needs a reason, as the API does (400 without);
 * `next_follow_up_at` is a `datetime-local` value, `""` for none. */
export function createLeadStageSchema(messages: LeadFormMessages) {
  return z
    .object({
      stage: z.enum(LEAD_SETTABLE_STAGES),
      lost_reason: z.string().trim().max(LEAD_LOST_REASON_MAX, messages.tooLong),
      next_follow_up_at: z.string(),
    })
    .superRefine((values, ctx) => {
      if (values.stage === LEAD_LOST_STAGE && values.lost_reason === "") {
        ctx.addIssue({
          code: "custom",
          path: ["lost_reason"],
          message: messages.lostReasonRequired,
        });
      }
    });
}

export const leadStageSchema = createLeadStageSchema(LEAD_FORM_MESSAGE_KEYS);
export type LeadStageValues = z.infer<typeof leadStageSchema>;

/** What `:convert` needs besides the lead: the class and date of birth only when the lead
 * lacks them. `campus_id` `""` leaves the campus to a campaign tied to one; `needsCampus` (a
 * school-wide campaign) makes it required. */
export function createConvertLeadSchema(
  messages: LeadFormMessages,
  needs: { classId: boolean; applicantDob: boolean; needsCampus?: boolean },
) {
  return z
    .object({
      admission_campaign_id: z.string().regex(Regex.UUID, messages.required),
      campus_id: z.string(),
      class_id: z.string(),
      applicant_dob: z.string(),
    })
    .superRefine((values, ctx) => {
      if (needs.classId && values.class_id === "") {
        ctx.addIssue({ code: "custom", path: ["class_id"], message: messages.required });
      }
      if (needs.needsCampus === true && values.campus_id === "") {
        ctx.addIssue({ code: "custom", path: ["campus_id"], message: messages.required });
      }
      if (needs.applicantDob && !Regex.ISO_DATE.test(values.applicant_dob)) {
        ctx.addIssue({ code: "custom", path: ["applicant_dob"], message: messages.required });
      }
    });
}

export type ConvertLeadValues = z.infer<ReturnType<typeof createConvertLeadSchema>>;
