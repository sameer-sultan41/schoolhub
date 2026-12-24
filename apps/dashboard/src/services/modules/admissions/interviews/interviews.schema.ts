import { z } from "zod";

import {
  INTERVIEW_MODES,
  INTERVIEW_RECOMMENDATIONS,
  INTERVIEW_REMARKS_MAX,
} from "./interviews-constant";

/** The interview forms' messages, passed in translated. */
export type InterviewFormMessages = Record<"required" | "tooLong" | "scoreInvalid", string>;

export const INTERVIEW_FORM_MESSAGE_KEYS: InterviewFormMessages = {
  required: "required",
  tooLong: "tooLong",
  scoreInvalid: "scoreInvalid",
};

const oneOf = (values: readonly string[], message: string) =>
  z.string().refine((value) => values.includes(value), message);

/** Scheduling: who is interviewed, by whom, when, how long and where. */
export function createScheduleInterviewSchema(messages: InterviewFormMessages) {
  return z.object({
    application_id: z.string().min(1, messages.required),
    interviewer_id: z.string().min(1, messages.required),
    scheduled_at: z.string().min(1, messages.required),
    duration_minutes: z.string().regex(/^[1-9]\d{0,3}$/, messages.required),
    mode: oneOf(INTERVIEW_MODES, messages.required),
    location: z.string().trim(),
  });
}
export const scheduleInterviewSchema = createScheduleInterviewSchema(INTERVIEW_FORM_MESSAGE_KEYS);
export type ScheduleInterviewValues = z.infer<typeof scheduleInterviewSchema>;

/** Rescheduling keeps the interviewer, length, mode and place unless changed. */
export function createRescheduleInterviewSchema(messages: InterviewFormMessages) {
  return z.object({
    scheduled_at: z.string().min(1, messages.required),
    interviewer_id: z.string(),
    duration_minutes: z.string().regex(/^[1-9]\d{0,3}$/, messages.required),
    mode: oneOf(INTERVIEW_MODES, messages.required),
    location: z.string().trim(),
  });
}
export const rescheduleInterviewSchema = createRescheduleInterviewSchema(
  INTERVIEW_FORM_MESSAGE_KEYS,
);
export type RescheduleInterviewValues = z.infer<typeof rescheduleInterviewSchema>;

/**
 * Recording a result: `completed` needs a score and a recommendation (the API refuses
 * without), `no_show` needs neither. The score is a decimal.
 */
export function createRecordResultSchema(messages: InterviewFormMessages) {
  return z
    .object({
      status: oneOf(["completed", "no_show"], messages.required),
      score: z.string().trim(),
      recommendation: z.string(),
      remarks: z.string().trim().max(INTERVIEW_REMARKS_MAX, messages.tooLong),
    })
    .superRefine((values, ctx) => {
      if (values.status !== "completed") return;
      if (values.score === "") {
        ctx.addIssue({ code: "custom", path: ["score"], message: messages.required });
      } else if (!/^\d{1,3}(\.\d{1,2})?$/.test(values.score)) {
        ctx.addIssue({ code: "custom", path: ["score"], message: messages.scoreInvalid });
      }
      if (!INTERVIEW_RECOMMENDATIONS.some((value) => value === values.recommendation)) {
        ctx.addIssue({ code: "custom", path: ["recommendation"], message: messages.required });
      }
    });
}
export const recordResultSchema = createRecordResultSchema(INTERVIEW_FORM_MESSAGE_KEYS);
export type RecordResultValues = z.infer<typeof recordResultSchema>;
