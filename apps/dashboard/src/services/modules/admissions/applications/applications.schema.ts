import { z } from "zod";

import {
  APPLICATION_OVERRIDE_REASON_MAX,
  APPLICATION_WITHDRAW_REASON_MAX,
} from "./applications-constant";

/** The application forms' messages, passed in translated. */
export type ApplicationFormMessages = Record<"required" | "tooLong", string>;

export const APPLICATION_FORM_MESSAGE_KEYS: ApplicationFormMessages = {
  required: "required",
  tooLong: "tooLong",
};

/** Withdrawing needs a reason (`WithdrawApplication.reason`, 400 without). */
export function createWithdrawApplicationSchema(messages: ApplicationFormMessages) {
  return z.object({
    reason: z
      .string()
      .trim()
      .min(1, messages.required)
      .max(APPLICATION_WITHDRAW_REASON_MAX, messages.tooLong),
  });
}

export const withdrawApplicationSchema = createWithdrawApplicationSchema(
  APPLICATION_FORM_MESSAGE_KEYS,
);
export type WithdrawApplicationValues = z.infer<typeof withdrawApplicationSchema>;

/** A late submit needs a reason (`SubmitApplication.override_reason`, 400 without). */
export function createLateSubmitSchema(messages: ApplicationFormMessages) {
  return z.object({
    override_reason: z
      .string()
      .trim()
      .min(1, messages.required)
      .max(APPLICATION_OVERRIDE_REASON_MAX, messages.tooLong),
  });
}

export const lateSubmitSchema = createLateSubmitSchema(APPLICATION_FORM_MESSAGE_KEYS);
export type LateSubmitValues = z.infer<typeof lateSubmitSchema>;
